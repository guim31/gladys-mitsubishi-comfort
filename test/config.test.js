// -----------------------------------------------------------------------------
// Configuration parsing: addresses, keys typed by hand, account, defaults.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeConfig, parseHosts, parseManualKeys } from '../src/config.js';

test('config: defaults', () => {
  assert.deepEqual(normalizeConfig({}), {
    hosts: [],
    invalidHosts: [],
    manualKeys: [],
    invalidKeys: 0,
    account: null,
    pollSeconds: 30,
    language: 'fr',
  });
});

test('config: addresses separated by commas, spaces or new lines, without duplicates', () => {
  assert.deepEqual(parseHosts('192.0.2.10, 192.0.2.010;192.0.2.11\n300.0.0.1 host.local'), {
    hosts: ['192.0.2.10', '192.0.2.11'],
    invalid: ['300.0.0.1', 'host.local'],
  });
});

test('config: keys typed by hand add their address; malformed entries are only counted', () => {
  const raw = '192.0.2.20,ZmFrZQ==,0A1B2C3D4E5F60718293A4B5; 192.0.2.21,nope ; x,y,z';
  const { keys, invalid } = parseManualKeys(raw);
  assert.deepEqual(keys, [
    { host: '192.0.2.20', password: 'ZmFrZQ==', cryptoSerial: '0a1b2c3d4e5f60718293a4b5' },
  ]);
  assert.equal(invalid, 2);
  const config = normalizeConfig({ hosts: '192.0.2.10', manual_keys: raw });
  assert.deepEqual(config.hosts, ['192.0.2.10', '192.0.2.20']);
});

test('config: the account needs both the email and the password', () => {
  assert.equal(normalizeConfig({ kumo_username: 'a@example.com' }).account, null);
  assert.deepEqual(
    normalizeConfig({ kumo_username: ' a@example.com ', kumo_password: 'pw' }).account,
    { username: 'a@example.com', password: 'pw' },
  );
  assert.equal(normalizeConfig({ poll_interval: '5', language: 'it' }).pollSeconds, 30);
});
