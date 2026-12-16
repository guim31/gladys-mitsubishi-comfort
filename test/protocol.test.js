// -----------------------------------------------------------------------------
// The Kumo protocol: the request signature (against vectors computed by
// pykumo itself), the local client (against the fake adapter: wrong key,
// memory shortage, unreachable, one request at a time) and the one-time key
// retrieval from the Kumo cloud (against the fake cloud).
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { decodeCredentials, signRequest } from '../src/kumo/token.js';
import { KumoClient, adapterError, wrap } from '../src/kumo/client.js';
import {
  CloudError,
  KumoCloud,
  extractPasswords,
  splitMessages,
  userIdOf,
} from '../src/kumo/cloud.js';
import { probeUnit, readUnit } from '../src/kumo/unit.js';
import { capabilitiesOf } from '../src/devices.js';
import { FAST_CLIENT, FakeKumo, KEYS, SENSOR, MHK2, cloudFor } from './helpers/world.js';
import { ACCESS_TOKEN } from './helpers/fakeCloud.js';

const vectors = JSON.parse(
  await readFile(new URL('./fixtures/kumo/token-vectors.json', import.meta.url), 'utf8'),
);

test('token: the signature matches pykumo on every vector', () => {
  for (const vector of vectors.vectors) {
    const credentials = decodeCredentials(vector);
    assert.equal(signRequest(credentials, Buffer.from(vector.body)), vector.token);
  }
});

test('token: malformed keys are refused before any request', () => {
  assert.equal(decodeCredentials({ password: 'not base64!', cryptoSerial: '00'.repeat(12) }), null);
  assert.equal(decodeCredentials({ password: 'dGVzdA==', cryptoSerial: '0011' }), null);
  assert.equal(decodeCredentials({ password: 'dGVzdA==', cryptoSerial: 'zz'.repeat(12) }), null);
  assert.ok(decodeCredentials({ password: 'dGVzdA==', cryptoSerial: 'AB'.repeat(12) }));
});

test('client: the query bodies are the ones pykumo sends', () => {
  assert.equal(
    JSON.stringify(wrap(['indoorUnit', 'status'])),
    '{"c":{"indoorUnit":{"status":{}}}}',
  );
  assert.equal(
    JSON.stringify(wrap(['indoorUnit', 'status'], { mode: 'cool' })),
    '{"c":{"indoorUnit":{"status":{"mode":"cool"}}}}',
  );
  assert.equal(adapterError({ _api_error: 'device_authentication_error' }).kind, 'auth');
  assert.equal(adapterError({ _api_error: 'serializer_error' }).kind, 'busy');
  assert.equal(adapterError({ r: { x: '__no_memory' } }).kind, 'busy');
  assert.equal(adapterError({ r: {} }), null);
});

async function adapter(t, fixture = SENSOR) {
  const unit = await new FakeKumo(fixture, '192.0.2.10').start();
  t.after(() => unit.close());
  const client = new KumoClient({
    timings: FAST_CLIENT,
    resolve: () => ({ hostname: '127.0.0.1', port: unit.port }),
  });
  return { unit, client };
}

test('client: reads and writes a unit with its key', async (t) => {
  const { unit, client } = await adapter(t);
  const status = await client.read('192.0.2.10', unit.keys, ['indoorUnit', 'status']);
  assert.equal(status.mode, 'heat');
  await client.write('192.0.2.10', unit.keys, ['indoorUnit', 'status'], { spCool: 23.5 });
  assert.equal(unit.status.spCool, 23.5);
});

test('client: a wrong key fails as "auth" after the retries', async (t) => {
  const { unit, client } = await adapter(t);
  const wrong = { password: KEYS[MHK2].password, cryptoSerial: KEYS[MHK2].cryptoSerial };
  await assert.rejects(client.read('192.0.2.10', wrong, ['indoorUnit', 'status']), {
    kind: 'auth',
  });
  assert.equal(unit.count('refused'), 3);
  await assert.rejects(
    client.read('192.0.2.10', wrong, ['indoorUnit', 'status'], [], { attempts: 1 }),
    {
      kind: 'auth',
    },
  );
  assert.equal(unit.count('refused'), 4);
});

test('client: a unit short of memory is read attribute by attribute', async (t) => {
  const { unit, client } = await adapter(t);
  unit.busyWholeReads = 3;
  const status = await client.read(
    '192.0.2.10',
    unit.keys,
    ['indoorUnit', 'status'],
    ['mode', 'roomTemp'],
  );
  assert.deepEqual(status, { mode: 'heat', roomTemp: 20 });
  assert.equal(unit.count('busy'), 3);
});

test('client: an adapter off or silent fails as "unreachable", once retried', async (t) => {
  const { unit, client } = await adapter(t);
  unit.online = false;
  await assert.rejects(client.read('192.0.2.10', unit.keys, ['indoorUnit', 'status']), {
    kind: 'unreachable',
  });
  unit.online = true;
  unit.hang = true;
  await assert.rejects(client.read('192.0.2.10', unit.keys, ['indoorUnit', 'status']), {
    kind: 'unreachable',
  });
});

test('client: one request at a time per adapter', async (t) => {
  const { unit, client } = await adapter(t);
  await Promise.all(
    Array.from({ length: 6 }, () => client.read('192.0.2.10', unit.keys, ['indoorUnit', 'status'])),
  );
  assert.equal(unit.maxInFlight, 1);
});

test('unit: a probe reads identity, capabilities, sensor and MHK2; a poll only what moves', async (t) => {
  const { unit, client } = await adapter(t);
  const probe = await probeUnit(client, '192.0.2.10', unit.keys);
  assert.equal(probe.info.serialNumber, '0000A1B2C3');
  assert.equal(probe.sensors.length, 1);
  assert.equal(probe.mhk2, null);
  const caps = capabilitiesOf(probe);
  assert.deepEqual(
    [caps.heat, caps.dry, caps.vent, caps.auto, caps.vane, caps.swing, caps.humiditySource],
    [true, true, true, true, true, true, 'sensor'],
  );
  const before = unit.requests.length;
  unit.tree.sensors['0'].humidity = 44;
  const reading = await readUnit(client, '192.0.2.10', unit.keys, caps);
  assert.equal(reading.humidity, 44);
  assert.equal(unit.requests.length - before, 2, 'status and sensor only');

  const { unit: ducted, client: other } = await adapter(t, MHK2);
  const mhk2 = capabilitiesOf(await probeUnit(other, '192.0.2.10', ducted.keys));
  assert.equal(mhk2.humiditySource, 'mhk2');
  assert.equal((await readUnit(other, '192.0.2.10', ducted.keys, mhk2)).humidity, 38);
});

test('cloud: socket helpers', () => {
  assert.deepEqual(splitMessages('2\x1e42["a"]'), ['2', '42["a"]']);
  assert.equal(userIdOf(ACCESS_TOKEN), '4242');
  assert.equal(userIdOf('garbage'), null);
  const raw = `42${JSON.stringify(['adapter_update', { deviceSerial: 'S1', password: 'cHc=' }])}\x1e42["other",{}]`;
  assert.deepEqual(extractPasswords(raw, new Set(['S1'])), { S1: 'cHc=' });
  assert.deepEqual(extractPasswords(raw, new Set(['S2'])), {});
});

test('cloud: login, units, crypto serials and passwords through the socket', async (t) => {
  const units = [new FakeKumo(SENSOR, '192.0.2.10'), new FakeKumo(MHK2, '192.0.2.11')];
  const cloud = await cloudFor(units).start();
  t.after(() => cloud.close());
  const client = new KumoCloud({
    username: cloud.username,
    password: cloud.password,
    settings: cloud.settings(),
  });
  const found = await client.fetchCredentials();
  assert.deepEqual(
    found.map((unit) => [unit.serial, unit.password, unit.cryptoSerial]),
    units.map((unit) => [unit.serial, unit.keys.password, unit.keys.cryptoSerial]),
  );
  assert.ok(cloud.calls.includes('GET /v3/devices/0000A1B2C3/status'));
});

test('cloud: a refused account and an unreachable cloud are told apart', async (t) => {
  const cloud = await cloudFor([]).start();
  t.after(() => cloud.close());
  const refused = new KumoCloud({ username: 'x', password: 'y', settings: cloud.settings() });
  await assert.rejects(
    refused.fetchCredentials(),
    (err) => err instanceof CloudError && err.kind === 'login',
  );
  const away = new KumoCloud({
    username: 'x',
    password: 'y',
    settings: { baseUrl: 'http://127.0.0.1:9', requestTimeoutMs: 500 },
  });
  await assert.rejects(away.fetchCredentials(), { kind: 'network' });
});

test('cloud: passwords never sent leave the keys incomplete, without hanging', async (t) => {
  const units = [new FakeKumo(SENSOR, '192.0.2.10')];
  const cloud = await cloudFor(units).start();
  t.after(() => cloud.close());
  cloud.sendPasswords = false;
  const client = new KumoCloud({
    username: cloud.username,
    password: cloud.password,
    settings: cloud.settings(),
  });
  const [unit] = await client.fetchCredentials();
  assert.equal(unit.password, '');
  assert.equal(unit.cryptoSerial, KEYS[SENSOR].cryptoSerial);
});
