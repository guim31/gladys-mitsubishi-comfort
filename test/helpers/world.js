// -----------------------------------------------------------------------------
// A complete test world: the SDK's fake Gladys, fake Kumo adapters (real HTTP
// servers on 127.0.0.1, known to the integration by 192.0.2.x addresses), an
// optional fake Kumo cloud, and a temporary /data, wired through
// registerHandlers. No timer runs unless asked: the tests read the units with
// `world.hub.pollAll()`.
// -----------------------------------------------------------------------------

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { registerHandlers } from '../../src/app.js';
import { KumoClient } from '../../src/kumo/client.js';
import { KumoCloud } from '../../src/kumo/cloud.js';
import { Store } from '../../src/store.js';
import { FIXTURES, FakeKumo, KEYS } from './fakeKumo.js';
import { FakeCloud } from './fakeCloud.js';

process.env.LOG_LEVEL ??= 'silent';

export const FAST_CLIENT = { timeoutMs: 150, minGapMs: 0, retryDelayMs: 5, adapterAttempts: 3 };

export const SENSOR = 'ductless-sensor';
export const COOL_ONLY = 'ductless-cool-only';
export const MHK2 = 'ducted-mhk2';

/** One fake adapter per fixture, at 192.0.2.10, .11... */
export function allUnits() {
  return FIXTURES.map((name, index) => new FakeKumo(name, `192.0.2.${10 + index}`));
}

/** The `manual_keys` text for these units. */
export const manualKeys = (units) =>
  units.map((unit) => `${unit.host},${unit.keys.password},${unit.keys.cryptoSerial}`).join('\n');

/** A fake cloud knowing these units. */
export const cloudFor = (units) =>
  new FakeCloud({
    units: units.map((unit) => ({
      serial: unit.serial,
      label: `Zone ${unit.serial.slice(-2)}`,
      ...KEYS[unit.fixture],
    })),
  });

/**
 * @param {object} [options]
 * @param {FakeKumo[]} [options.units] the fake adapters
 * @param {object} [options.config] raw config; default: manual keys of every unit
 * @param {FakeCloud} [options.cloud] a fake Kumo cloud (started here)
 */
export async function createWorld({
  units = [new FakeKumo(SENSOR, '192.0.2.10')],
  config,
  cloud = null,
  created = [],
  connect = true,
  dataDir = mkdtempSync(join(tmpdir(), 'gladys-kumo-')),
  timings = {},
  timers = false,
  now,
} = {}) {
  for (const unit of units) {
    if (!unit.server) {
      await unit.start();
    }
  }
  if (cloud && !cloud.server) {
    await cloud.start();
  }
  const byHost = new Map(units.map((unit) => [unit.host, unit]));
  const client = new KumoClient({
    timings: FAST_CLIENT,
    // An address without a fake adapter: a closed port.
    resolve: (host) => ({ hostname: '127.0.0.1', port: byHost.get(host)?.port ?? 9 }),
  });
  const gladys = createFakeGladys({
    config: config ?? { language: 'en', manual_keys: manualKeys(units) },
    devices: created,
  });
  const app = registerHandlers(gladys, {
    store: new Store(dataDir),
    client,
    // Never the real cloud: a closed port when the test has no fake one.
    createCloud: (account) =>
      new KumoCloud({
        ...account,
        settings: cloud?.settings() ?? {
          baseUrl: 'http://127.0.0.1:9',
          socketUrl: 'http://127.0.0.1:9',
        },
      }),
    timers,
    timings,
    now,
  });
  const world = {
    gladys,
    fake: gladys.fake,
    units,
    cloud,
    app,
    hub: app.hub,
    dataDir,
    async stop() {
      await app.stop();
      await Promise.all(units.map((unit) => unit.close()));
      if (cloud) {
        await cloud.close();
      }
    },
  };
  if (connect) {
    await gladys.connect();
    await app.ready;
  }
  return world;
}

export const deviceId = (gladys, serial) => gladys.externalIds('kumo', serial).device;
export const featureId = (gladys, serial, key) => gladys.externalIds('kumo', serial).feature(key);

/** Add every discovered device in Gladys, as the user would. */
export async function createAll(world) {
  for (const device of world.fake.discoveredDevices) {
    await world.fake.deviceCreated(device);
  }
  await world.hub.idle();
}

export { FakeKumo, FakeCloud, KEYS };
