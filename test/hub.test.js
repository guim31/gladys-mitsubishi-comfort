// -----------------------------------------------------------------------------
// The integration end to end, against the SDK's fake Gladys and fake Kumo
// adapters: keys typed or fetched from the cloud, states, commands, triggers,
// scene actions, the Search action and the widget.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AC_MODE, FEATURE_KEYS as F } from '../src/devices.js';
import { CHANGES, TRIGGERS, WIDGET_KEY } from '../src/hub.js';
import {
  COOL_ONLY,
  FakeKumo,
  KEYS,
  MHK2,
  SENSOR,
  allUnits,
  cloudFor,
  createAll,
  createWorld,
  deviceId,
  featureId,
  manualKeys,
} from './helpers/world.js';

async function created(t, options) {
  const world = await createWorld(options);
  t.after(() => world.stop());
  await createAll(world);
  return world;
}

const state = (world, unit, key) => world.fake.lastState(featureId(world.gladys, unit.serial, key));
const setValue = (world, unit, key, value) =>
  world.fake.setValue(
    { external_id: deviceId(world.gladys, unit.serial) },
    { external_id: featureId(world.gladys, unit.serial, key) },
    value,
  );

test('manual keys: every unit is discovered with its features and states', async (t) => {
  const units = allUnits();
  const world = await created(t, { units });
  assert.equal(world.fake.discoveredDevices.length, 3);
  const [sensor, coolOnly, ducted] = units;
  const names = world.fake.discoveredDevices.map((device) => device.name);
  assert.deepEqual(names, ['Mitsubishi Living Room', 'Mitsubishi Office', 'Mitsubishi F7A8B9']);
  assert.equal(world.fake.connectionStatus.connected, true);

  assert.equal(state(world, sensor, F.POWER), 1);
  assert.equal(state(world, sensor, F.MODE), AC_MODE.HEATING);
  assert.equal(state(world, sensor, F.TARGET), 21, 'heat mode: the heating setpoint');
  assert.equal(state(world, sensor, F.INDOOR), 20);
  assert.equal(state(world, sensor, F.HUMIDITY), 41);
  assert.equal(state(world, sensor, F.FAN), 2, 'quiet');
  assert.equal(state(world, sensor, F.VANE), 4, 'midpoint: position 3');

  assert.equal(state(world, coolOnly, F.POWER), 0);
  assert.equal(state(world, coolOnly, F.FAN), 3, '4-speed "Low"');
  const coolDevice = world.fake.discoveredDevices[1];
  const mode = coolDevice.features.find((feature) => feature.external_id.endsWith(':mode'));
  assert.deepEqual(
    mode.supported_options.map((option) => option.value),
    [AC_MODE.COOLING, AC_MODE.DRYING, AC_MODE.FAN],
  );
  assert.ok(!coolDevice.features.some((feature) => feature.external_id.endsWith(':vane')));
  assert.ok(!coolDevice.features.some((feature) => feature.external_id.endsWith(':humidity')));

  assert.equal(state(world, ducted, F.MODE), AC_MODE.AUTO, 'autoHeat is auto');
  assert.equal(state(world, ducted, F.TARGET), 22.5, 'auto: middle of 21.5 and 23.5');
  assert.equal(state(world, ducted, F.HUMIDITY), 38, 'MHK2 humidity');
  assert.equal(state(world, ducted, F.FAN), 0);
});

test('cloud: the keys are fetched once, matched to the addresses, then everything is local', async (t) => {
  const units = [new FakeKumo(SENSOR, '192.0.2.10'), new FakeKumo(MHK2, '192.0.2.11')];
  const cloud = cloudFor(units);
  const config = {
    language: 'fr',
    hosts: '192.0.2.10, 192.0.2.11',
    kumo_username: cloud.username,
    kumo_password: cloud.password,
  };
  const world = await createWorld({ units, cloud, config });
  t.after(() => world.stop());
  assert.equal(world.fake.discoveredDevices.length, 2);
  assert.equal(cloud.calls.filter((call) => call === 'POST /v3/login').length, 1);
  // Names from the adapter, else from the Comfort app zone.
  assert.deepEqual(
    world.fake.discoveredDevices.map((device) => device.name),
    ['Mitsubishi Living Room', 'Mitsubishi Zone B9'],
  );
  // The keys are kept under /data (mode 600): a restart does not ask the cloud.
  const saved = JSON.parse(await readFile(join(world.dataDir, 'kumo-state.json'), 'utf8'));
  assert.equal(Object.keys(saved.cloudKeys).length, 2);
  await world.app.stop();
  const again = await createWorld({ units, cloud, config, dataDir: world.dataDir });
  t.after(() => again.app.stop());
  assert.equal(again.fake.discoveredDevices.length, 2);
  assert.equal(cloud.calls.filter((call) => call === 'POST /v3/login').length, 1);
});

test('search: reports the units, asks the cloud again, and fails in red when none answers', async (t) => {
  const units = [new FakeKumo(SENSOR, '192.0.2.10')];
  const cloud = cloudFor(units);
  const world = await createWorld({
    units,
    cloud,
    config: {
      hosts: '192.0.2.10 192.0.2.99 300.1.1.1',
      kumo_username: cloud.username,
      kumo_password: cloud.password,
    },
  });
  t.after(() => world.stop());
  const ack = await world.fake.action('search', {});
  assert.equal(ack.success, true);
  assert.match(
    ack.data.message.fr,
    /1 unité\(s\) intérieure\(s\), 1 répondent : Mitsubishi Living Room \(192\.0\.2\.10\)/,
  );
  assert.match(ack.data.message.fr, /Pas de réponse de 192\.0\.2\.99/);
  assert.match(ack.data.message.fr, /Cloud Kumo : 1 unité\(s\), clés de 1 récupérées/);
  assert.match(ack.data.message.en, /Ignored addresses: 300\.1\.1\.1/);
  assert.equal(cloud.calls.filter((call) => call === 'POST /v3/login').length, 2);

  units[0].online = false;
  cloud.password = 'changed';
  await world.hub.pollAll();
  await world.hub.pollAll();
  const failed = await world.fake.action('search', {});
  assert.equal(failed.success, false);
  assert.match(failed.error.fr, /ne répond pas/);
  assert.match(failed.error.fr, /le compte est refusé/);
});

test('search: a wrong key typed by hand is said, in red', async (t) => {
  const unit = new FakeKumo(SENSOR, '192.0.2.10');
  const world = await createWorld({
    units: [unit],
    config: {
      manual_keys: `192.0.2.10,${KEYS[MHK2].password},${KEYS[MHK2].cryptoSerial};bad-entry`,
    },
  });
  t.after(() => world.stop());
  assert.equal(world.fake.discoveredDevices.length, 0);
  assert.equal(world.fake.connectionStatus.connected, false);
  assert.match(world.fake.connectionStatus.message.fr, /clé valide/);
  const ack = await world.fake.action('search', {});
  assert.equal(ack.success, false);
  assert.match(ack.error.fr, /Aucune clé valide pour 192\.0\.2\.10/);
  assert.match(ack.error.fr, /1 clé\(s\) ignorée\(s\)/);
  assert.ok(!JSON.stringify(ack.error).includes(KEYS[MHK2].password), 'never echoes a key');
});

test('no address at all: the connection status says what to do', async (t) => {
  const world = await createWorld({ units: [], config: {} });
  t.after(() => world.stop());
  assert.equal(world.fake.connectionStatus.connected, false);
  assert.match(world.fake.connectionStatus.message.en, /Enter the IP address/);
});

test('commands: power keeps the mode, a mode chosen while off waits for the next "on"', async (t) => {
  const unit = new FakeKumo(SENSOR, '192.0.2.10');
  const world = await created(t, { units: [unit] });
  assert.equal((await setValue(world, unit, F.POWER, 0)).success, true);
  assert.equal(unit.status.mode, 'off');
  assert.equal(state(world, unit, F.POWER), 0);
  assert.equal(state(world, unit, F.MODE), AC_MODE.HEATING, 'the mode stays shown');

  assert.equal((await setValue(world, unit, F.MODE, AC_MODE.COOLING)).success, true);
  assert.equal(unit.status.mode, 'off', 'not started by a mode change');
  assert.equal(state(world, unit, F.MODE), AC_MODE.COOLING);
  assert.equal(state(world, unit, F.TARGET), 24, 'the cooling setpoint now');

  await setValue(world, unit, F.POWER, 1);
  assert.equal(unit.status.mode, 'cool');
  await setValue(world, unit, F.MODE, AC_MODE.DRYING);
  assert.equal(unit.status.mode, 'dry', 'while on, a mode change applies');
});

test('commands: setpoint per mode, within the unit bounds; auto moves both setpoints', async (t) => {
  const units = [new FakeKumo(SENSOR, '192.0.2.10'), new FakeKumo(MHK2, '192.0.2.11')];
  const world = await created(t, { units });
  const [sensor, ducted] = units;
  await setValue(world, sensor, F.TARGET, 22.3);
  assert.equal(sensor.status.spHeat, 22.5, 'rounded to 0.5 °C');
  assert.equal(sensor.status.spCool, 24, 'the cooling side untouched');
  await setValue(world, sensor, F.TARGET, 40);
  assert.equal(sensor.status.spHeat, 31, 'clamped to the profile maximum');

  await setValue(world, ducted, F.TARGET, 20);
  assert.deepEqual([ducted.status.spHeat, ducted.status.spCool], [19, 21], 'same 2 °C gap');
  assert.equal(state(world, ducted, F.TARGET), 20);
  assert.deepEqual(ducted.writes.at(-1), { indoorUnit: { status: { spHeat: 19, spCool: 21 } } });
});

test('commands: fan speed and vane by name; refused values come back in red', async (t) => {
  const units = [new FakeKumo(SENSOR, '192.0.2.10'), new FakeKumo(COOL_ONLY, '192.0.2.11')];
  const world = await created(t, { units });
  const [sensor, coolOnly] = units;
  await setValue(world, sensor, F.FAN, 5);
  assert.equal(sensor.status.fanSpeed, 'superPowerful');
  await setValue(world, sensor, F.VANE, 1);
  assert.equal(sensor.status.vaneDir, 'swing');
  await setValue(world, coolOnly, F.FAN, 3);
  assert.equal(coolOnly.status.fanSpeed, 'Low', 'capital L on a 4-speed unit');

  const noAuto = await setValue(world, coolOnly, F.FAN, 0);
  assert.equal(noAuto.success, false);
  assert.equal(noAuto.error.fr, 'Valeur refusée par cette unité intérieure.');
  const noHeat = await setValue(world, coolOnly, F.MODE, AC_MODE.HEATING);
  assert.equal(noHeat.success, false);
  assert.equal(noHeat.error.fr, 'Cette unité intérieure ne propose pas ce mode.');
  const readOnly = await setValue(world, sensor, F.INDOOR, 3);
  assert.equal(readOnly.success, false);
});

test('commands: an unreachable unit, or one refusing its key, answers in red', async (t) => {
  const unit = new FakeKumo(SENSOR, '192.0.2.10');
  const world = await created(t, { units: [unit] });
  unit.online = false;
  const away = await setValue(world, unit, F.POWER, 0);
  assert.equal(away.success, false);
  assert.match(away.error.fr, /ne répond pas/);
  unit.online = true;
  unit.keys = { ...KEYS[MHK2] };
  const refused = await setValue(world, unit, F.POWER, 0);
  assert.equal(refused.success, false);
  assert.match(refused.error.en, /refuses the key/);
});

test('polling: changes outside Gladys fire the trigger, Gladys commands never do', async (t) => {
  const unit = new FakeKumo(SENSOR, '192.0.2.10');
  const world = await created(t, { units: [unit] });
  const events = () => world.fake.sceneEvents.filter((event) => event.key === TRIGGERS.CHANGED);
  await setValue(world, unit, F.POWER, 0);
  await world.hub.pollAll();
  assert.equal(events().length, 0);

  unit.status.mode = 'cool';
  await world.hub.pollAll();
  unit.status.spCool = 22;
  await world.hub.pollAll();
  unit.status.mode = 'off';
  await world.hub.pollAll();
  await world.hub.idle();
  assert.deepEqual(
    events().map((event) => event.data.change),
    [CHANGES.TURNED_ON, CHANGES.SETTINGS, CHANGES.TURNED_OFF],
  );
  assert.deepEqual(events()[1].data, {
    device: deviceId(world.gladys, unit.serial),
    change: 'settings',
    power: 'on',
    mode: 'cool',
    target_temperature: 22,
    indoor_temperature: 20,
  });
  assert.equal(state(world, unit, F.TARGET), 22);
});

test('polling: a filter to clean fires its trigger once', async (t) => {
  const unit = new FakeKumo(SENSOR, '192.0.2.10');
  const world = await created(t, { units: [unit] });
  unit.status.filterDirty = true;
  await world.hub.pollAll();
  await world.hub.pollAll();
  await world.hub.idle();
  const events = world.fake.sceneEvents.filter((event) => event.key === TRIGGERS.FILTER);
  assert.deepEqual(
    events.map((event) => event.data),
    [{ device: deviceId(world.gladys, unit.serial) }],
  );
});

test('polling: a unit lost and back changes its badge and the connection status', async (t) => {
  const unit = new FakeKumo(SENSOR, '192.0.2.10');
  const world = await created(t, { units: [unit] });
  unit.online = false;
  await world.hub.pollAll();
  await world.hub.pollAll();
  await world.hub.idle();
  assert.equal(world.fake.transports.at(-1).transport, 'unreachable');
  assert.equal(world.fake.connectionStatus.connected, false);
  unit.online = true;
  await world.hub.pollAll();
  assert.equal(world.fake.transports.at(-1).transport, 'local');
  assert.equal(world.fake.connectionStatus.connected, true);
});

test('onDeviceCreated: every state is published again, and the widget nudged', async (t) => {
  const unit = new FakeKumo(SENSOR, '192.0.2.10');
  const world = await created(t, { units: [unit] });
  const before = world.fake.states.length;
  const refreshes = world.fake.widgetRefreshes.length;
  await world.fake.deviceCreated(world.fake.discoveredDevices[0]);
  assert.ok(world.fake.states.length - before >= 6);
  assert.ok(world.fake.widgetRefreshes.length > refreshes);
});

test('scene action apply_settings: one request with mode, setpoint and fan; failures in red', async (t) => {
  const unit = new FakeKumo(COOL_ONLY, '192.0.2.10');
  const world = await created(t, { units: [unit] });
  const device = deviceId(world.gladys, unit.serial);
  const ack = await world.fake.sceneAction('apply_settings', {
    device,
    mode: 'cool',
    target_temperature: '22,5',
    fan_speed: 'high',
  });
  assert.equal(ack.success, true);
  assert.deepEqual(ack.data.outputs, { indoor_temperature: 27.5 });
  assert.deepEqual(unit.writes.at(-1), {
    indoorUnit: { status: { mode: 'cool', spCool: 22.5, fanSpeed: 'superPowerful' } },
  });
  const heat = await world.fake.sceneAction('apply_settings', { device, mode: 'heat' });
  assert.equal(heat.success, false);
  assert.equal(heat.error.fr, 'Cette unité intérieure ne propose pas ce mode.');
  const unknown = await world.fake.sceneAction('apply_settings', {
    device: 'kumo:nope',
    mode: 'cool',
  });
  assert.equal(unknown.success, false);
  assert.match(unknown.error.fr, /inconnue/);
});

test('scene action turn_off_all: every unit on; none in Gladys is a red failure', async (t) => {
  const units = allUnits();
  const world = await created(t, { units });
  const ack = await world.fake.sceneAction('turn_off_all', {});
  assert.equal(ack.success, true);
  assert.deepEqual(ack.data.outputs, { count: 2 });
  assert.ok(units.every((unit) => unit.status.mode === 'off'));

  const empty = await createWorld({ units: [new FakeKumo(SENSOR, '192.0.2.20')] });
  t.after(() => empty.stop());
  const none = await empty.fake.sceneAction('turn_off_all', {});
  assert.equal(none.success, false);
  assert.match(none.error.fr, /Aucune unité intérieure Mitsubishi dans Gladys/);
});

test('widget: one row per unit with the Gladys names, a button that can be hidden', async (t) => {
  const units = allUnits();
  const world = await created(t, { units });
  await world.fake.deviceUpdated({ ...world.fake.devices[0], name: 'Salon' });
  const ack = await world.fake.widgetGet(WIDGET_KEY, { settings: {}, language: 'fr' });
  assert.equal(ack.success, true);
  const [caption, status, button] = ack.data.content.components;
  assert.equal(caption.text, '2 / 3 en marche');
  assert.deepEqual(
    status.items.map((item) => [item.label, item.value]),
    [
      ['Mitsubishi F7A8B9', 'Auto · 22,5 °C · 22 °C'],
      ['Mitsubishi Office', 'Arrêt · 27,5 °C'],
      ['Salon', 'Chaud · 21 °C · 20 °C'],
    ],
  );
  assert.equal(button.label, 'Tout éteindre');
  const hidden = await world.fake.widgetGet(WIDGET_KEY, {
    settings: { show_turn_off_all: false },
    language: 'en',
  });
  assert.equal(hidden.data.content.components.length, 2);

  const action = await world.fake.widgetAction(WIDGET_KEY, 'all_off', {}, { settings: {} });
  assert.equal(action.success, true);
  assert.equal(action.data.message.fr, 'Unités intérieures éteintes : 2');
  const bad = await world.fake.widgetAction(WIDGET_KEY, 'nope', {}, { settings: {} });
  assert.equal(bad.success, false);
});

test('a unit whose adapter gives no serial keeps a stable id from its key', async (t) => {
  const unit = new FakeKumo(SENSOR, '192.0.2.10');
  delete unit.tree.adapter.info;
  const world = await createWorld({ units: [unit], config: { manual_keys: manualKeys([unit]) } });
  t.after(() => world.stop());
  const [device] = world.fake.discoveredDevices;
  assert.match(device.external_id, /:kumo:key-[0-9a-f]{12}$/);
});

// --- Paths found by the review ------------------------------------------------

test('a unit refusing its key while polling goes unreachable; swapped addresses are found again', async (t) => {
  const units = [new FakeKumo(SENSOR, '192.0.2.10'), new FakeKumo(MHK2, '192.0.2.11')];
  const world = await created(t, { units, timings: { lostRescanMs: 0 } });
  // DHCP swaps the two adapters: each address now answers with the other keys.
  // (each fake server stays at its address, its identity moves)
  const [a, b] = units;
  [a.keys, b.keys] = [b.keys, a.keys];
  [a.tree, b.tree] = [b.tree, a.tree];
  await world.hub.pollAll();
  await world.hub.pollAll();
  await world.hub.idle();
  const records = [...world.hub.records.values()];
  assert.ok(
    records.every((record) => record.reachable === true),
    'both found again',
  );
  assert.deepEqual(records.map((record) => [record.serial, record.host]).sort(), [
    ['0000A1B2C3', '192.0.2.11'],
    ['0000F7A8B9', '192.0.2.10'],
  ]);
  assert.equal(world.fake.discoveredDevices.length, 2, 'no new device');
});

test('a unit refusing its key is shown unreachable, not frozen as running', async (t) => {
  const unit = new FakeKumo(SENSOR, '192.0.2.10');
  const world = await created(t, { units: [unit] });
  unit.keys = { ...KEYS[MHK2] };
  await world.hub.pollAll();
  await world.hub.pollAll();
  await world.hub.idle();
  assert.equal(world.fake.transports.at(-1).transport, 'unreachable');
});

test('an adapter too busy to give its identity is retried, never given a temporary id', async (t) => {
  const unit = new FakeKumo(SENSOR, '192.0.2.10');
  unit.busyInfo = true;
  const world = await createWorld({ units: [unit] });
  t.after(() => world.stop());
  assert.equal(world.fake.discoveredDevices.length, 0);
  unit.busyInfo = false;
  await world.hub.rediscover();
  assert.deepEqual(
    world.fake.discoveredDevices.map((device) => device.external_id.split(':').pop()),
    ['0000A1B2C3'],
  );
});

test('an adapter error on a command comes back in red, in every language', async (t) => {
  const unit = new FakeKumo(SENSOR, '192.0.2.10');
  const world = await created(t, { units: [unit] });
  unit.writeError = 'invalid_value';
  const ack = await setValue(world, unit, F.TARGET, 22);
  assert.equal(ack.success, false);
  assert.equal(ack.error.fr, "L'unité intérieure a refusé la commande.");
  const scene = await world.fake.sceneAction('turn_off_all', {});
  assert.equal(scene.success, false);
  assert.match(scene.error.de, /^Die Inneneinheit hat den Befehl abgelehnt\. Nicht ausgeschaltet/);
});

test('a mode change reads the unit first: on by remote, it applies; unreachable, it fails', async (t) => {
  const unit = new FakeKumo(SENSOR, '192.0.2.10');
  const world = await created(t, { units: [unit] });
  await setValue(world, unit, F.POWER, 0);
  unit.status.mode = 'heat'; // turned on by the remote, not read yet
  await setValue(world, unit, F.MODE, AC_MODE.COOLING);
  assert.equal(unit.status.mode, 'cool', 'applied, not only remembered');
  unit.online = false;
  const ack = await setValue(world, unit, F.MODE, AC_MODE.HEATING);
  assert.equal(ack.success, false);
  assert.match(ack.error.fr, /ne répond pas/);
});

test('turn_off_all reaches a unit the cache believes off', async (t) => {
  const unit = new FakeKumo(COOL_ONLY, '192.0.2.10');
  const world = await created(t, { units: [unit] });
  unit.status.mode = 'cool'; // turned on by the remote since the last reading
  const ack = await world.fake.sceneAction('turn_off_all', {});
  assert.equal(ack.success, true);
  assert.equal(unit.status.mode, 'off');
});

test('a configuration saved during a discovery is probed after it', async (t) => {
  const units = [new FakeKumo(SENSOR, '192.0.2.10'), new FakeKumo(MHK2, '192.0.2.11')];
  const world = await createWorld({ units, config: { manual_keys: manualKeys([units[0]]) } });
  t.after(() => world.stop());
  const running = world.hub.rediscover({ onlyMissing: true });
  await world.fake.configUpdated({ manual_keys: manualKeys(units) });
  await running;
  await world.hub.idle();
  assert.equal(world.fake.discoveredDevices.length, 2);
});

test('the polling timer runs even when the first publications fail', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const unit = new FakeKumo(SENSOR, '192.0.2.10');
  const world = await createWorld({ units: [unit], timers: true, connect: false });
  t.after(() => world.stop());
  t.mock.method(world.gladys, 'publishDiscoveredDevices', async () => {
    throw new Error('Gladys hiccup');
  });
  await world.gladys.connect();
  await world.app.ready;
  assert.ok(world.hub.pollTimer, 'timer started');
});

test('auto mode: both setpoints stay on the 0.5 °C grid', async (t) => {
  const unit = new FakeKumo(MHK2, '192.0.2.10');
  unit.status.spCool = 23; // gap 1.5
  const world = await created(t, { units: [unit] });
  await setValue(world, unit, F.TARGET, 22);
  assert.deepEqual([unit.status.spHeat, unit.status.spCool], [21.5, 23]);
});

// --- Second review ---------------------------------------------------------------

test('turn_off_all leaves out a unit shown unreachable, and succeeds for the others', async (t) => {
  const units = [new FakeKumo(SENSOR, '192.0.2.10'), new FakeKumo(MHK2, '192.0.2.11')];
  const world = await created(t, { units });
  const [on, unplugged] = units;
  unplugged.online = false;
  await world.hub.pollAll();
  await world.hub.pollAll();
  await world.hub.idle();
  const ack = await world.fake.sceneAction('turn_off_all', {});
  assert.equal(ack.success, true);
  assert.equal(on.status.mode, 'off');
});

test('a setpoint goes to the mode the unit is in now, not the cached one', async (t) => {
  const unit = new FakeKumo(SENSOR, '192.0.2.10');
  const world = await created(t, { units: [unit] });
  const heat = unit.status.spHeat;
  unit.status.mode = 'cool'; // changed by the remote, not read yet
  await setValue(world, unit, F.TARGET, 24);
  assert.equal(unit.status.spCool, 24);
  assert.equal(unit.status.spHeat, heat);
});

test('"on" keeps the mode a remote started instead of the remembered one', async (t) => {
  const unit = new FakeKumo(SENSOR, '192.0.2.10');
  const world = await created(t, { units: [unit] });
  await setValue(world, unit, F.POWER, 0); // remembered: heat
  unit.status.mode = 'cool'; // turned on by the remote, not read yet
  await setValue(world, unit, F.POWER, 1);
  assert.equal(unit.status.mode, 'cool');
});

test('a unit whose address now answers for another unit is shown unreachable', async (t) => {
  const units = [new FakeKumo(SENSOR, '192.0.2.10'), new FakeKumo(MHK2, '192.0.2.11')];
  const world = await created(t, { units });
  const [a, b] = units;
  b.online = false;
  await world.hub.pollAll();
  await world.hub.pollAll();
  await world.hub.idle();
  // DHCP gives the address of A (gone, not polled yet) to B.
  [a.keys, a.tree] = [b.keys, b.tree];
  await world.hub.rediscover();
  const record = (unit) => world.hub.records.get(unit.serial);
  assert.equal(record(b).host, '192.0.2.10');
  assert.equal(record(b).reachable, true);
  assert.equal(record(a).reachable, false);
});

test('a search during a passing silence does not mark the unit lost at once', async (t) => {
  const unit = new FakeKumo(SENSOR, '192.0.2.10');
  const world = await created(t, { units: [unit] });
  const record = world.hub.records.get(unit.serial);
  unit.online = false;
  await world.hub.rediscover();
  assert.equal(record.reachable, true, 'one silence');
  await world.hub.rediscover();
  assert.equal(record.reachable, false, 'two in a row');
});

test('a partial "turn all off" names the units left running', async (t) => {
  const units = [new FakeKumo(SENSOR, '192.0.2.10'), new FakeKumo(MHK2, '192.0.2.11')];
  const world = await created(t, { units });
  units[1].writeError = 'invalid_value';
  const ack = await world.fake.sceneAction('turn_off_all', {});
  assert.equal(ack.success, false);
  assert.match(ack.error.fr, /refusé la commande\. Non éteintes : Mitsubishi F7A8B9\.$/);
  assert.equal(units[0].status.mode, 'off');
});

test('a bug during a command comes back in red, and a mode change reads the status only', async (t) => {
  const unit = new FakeKumo(SENSOR, '192.0.2.10');
  const world = await created(t, { units: [unit] });
  const before = unit.requests.length;
  await setValue(world, unit, F.MODE, AC_MODE.COOLING);
  const reads = unit.requests.slice(before).filter((entry) => entry.kind === 'read');
  assert.equal(reads.length, 1, 'no humidity read');
  t.mock.method(world.hub.client, 'write', async () => {
    throw new TypeError('boom');
  });
  const ack = await setValue(world, unit, F.FAN, 3);
  assert.equal(ack.success, false);
  assert.equal(ack.error.fr, "L'unité intérieure a refusé la commande.");
});
