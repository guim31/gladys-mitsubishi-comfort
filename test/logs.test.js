// -----------------------------------------------------------------------------
// What the container writes at the default level (info): the life of the
// units and of Gladys, never one line per reading, a repeated failure once,
// and never a key nor the account password. Also: the hub reads the units by
// its own timer, without onPoll.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GladysApiError } from '@gladysassistant/integration-sdk';
import { FEATURE_KEYS } from '../src/devices.js';
import {
  FakeKumo,
  KEYS,
  MHK2,
  SENSOR,
  cloudFor,
  createAll,
  createWorld,
  deviceId,
  featureId,
} from './helpers/world.js';

async function capture(t, fn, level = 'info') {
  const lines = [];
  const previous = process.env.LOG_LEVEL;
  process.env.LOG_LEVEL = level;
  // The test runner reports through stdout in binary chunks: let them pass,
  // or a test result written meanwhile would be lost.
  const intercept = (stream) => {
    const original = stream.write.bind(stream);
    return (chunk, ...rest) => {
      if (typeof chunk !== 'string') {
        return original(chunk, ...rest);
      }
      lines.push(...chunk.split('\n').filter(Boolean));
      return true;
    };
  };
  const stdout = t.mock.method(process.stdout, 'write', intercept(process.stdout));
  const stderr = t.mock.method(process.stderr, 'write', intercept(process.stderr));
  try {
    await fn();
  } finally {
    stdout.mock.restore();
    stderr.mock.restore();
    process.env.LOG_LEVEL = previous;
  }
  return lines;
}

async function createdWorld(t, options) {
  const world = await createWorld(options);
  t.after(() => world.stop());
  await createAll(world);
  return world;
}

const lastState = (world, unit, key) =>
  world.fake.lastState(featureId(world.gladys, unit.serial, key));

test('logs: normal readings, with changes, write nothing at the info level', async (t) => {
  const unit = new FakeKumo(SENSOR, '192.0.2.10');
  const world = await createdWorld(t, { units: [unit] });
  const lines = await capture(t, async () => {
    for (const temperature of [20.5, 21, 21.5, 21.5]) {
      unit.status.roomTemp = temperature;
      await world.hub.pollAll();
    }
    await world.hub.rediscover({ onlyMissing: true });
    await world.hub.idle();
  });
  assert.equal(lastState(world, unit, FEATURE_KEYS.INDOOR), 21.5);
  assert.deepEqual(lines, []);
});

test('logs: one line per command of the user, nothing else', async (t) => {
  const unit = new FakeKumo(SENSOR, '192.0.2.10');
  const world = await createdWorld(t, { units: [unit] });
  const lines = await capture(t, async () => {
    await world.fake.setValue(
      { external_id: deviceId(world.gladys, unit.serial) },
      { external_id: featureId(world.gladys, unit.serial, FEATURE_KEYS.TARGET) },
      23,
    );
  });
  assert.equal(lines.length, 1, lines.join('\n'));
  assert.match(lines[0], /\[INFO\].*Mitsubishi Living Room: target-temperature set to 23/);
});

test('logs: no key nor account password ever, even at the debug level', async (t) => {
  const units = [new FakeKumo(SENSOR, '192.0.2.10'), new FakeKumo(MHK2, '192.0.2.11')];
  const cloud = cloudFor(units);
  let world;
  const lines = await capture(
    t,
    async () => {
      world = await createdWorld(t, {
        units,
        cloud,
        config: {
          hosts: '192.0.2.10,192.0.2.11',
          kumo_username: cloud.username,
          kumo_password: cloud.password,
        },
      });
      units[0].keys = { ...KEYS[MHK2] }; // keys changed: refused, then searched again
      await world.hub.pollAll();
      await world.fake.action('search', {});
      await world.hub.idle();
    },
    'debug',
  );
  assert.ok(lines.length > 0, 'the debug level writes something');
  const text = lines.join('\n');
  for (const key of Object.values(KEYS)) {
    assert.ok(!text.includes(key.password), 'a unit password reached the logs');
    assert.ok(!text.includes(key.cryptoSerial), 'a crypto serial reached the logs');
  }
  assert.ok(!text.includes(cloud.password), 'the account password reached the logs');
});

test('logs: Gladys refusing the states at every reading is said once, and its return once', async (t) => {
  const unit = new FakeKumo(SENSOR, '192.0.2.10');
  const world = await createdWorld(t, { units: [unit] });
  const refusal = t.mock.method(world.gladys, 'publishChangedStates', async () => {
    throw new GladysApiError(503, 'SERVICE_UNAVAILABLE', 'Gladys is restarting');
  });
  const failing = await capture(t, async () => {
    for (const temperature of [21, 22, 23, 24]) {
      unit.status.roomTemp = temperature;
      await world.hub.pollAll();
    }
    await world.hub.idle();
  });
  assert.equal(failing.length, 1, failing.join('\n'));
  assert.match(failing[0], /\[WARN\].*Gladys does not take the Kumo updates: Gladys is restarting/);

  refusal.mock.restore();
  const back = await capture(t, async () => {
    await world.hub.pollAll();
    await world.hub.pollAll();
  });
  assert.equal(back.length, 1, back.join('\n'));
  assert.match(back[0], /\[INFO\].*Gladys takes the Kumo updates again/);
  assert.equal(lastState(world, unit, FEATURE_KEYS.INDOOR), 24);
});

test('logs: a unit lost and back is said once each way', async (t) => {
  const unit = new FakeKumo(SENSOR, '192.0.2.10');
  const world = await createdWorld(t, { units: [unit] });
  unit.online = false;
  const lost = await capture(t, async () => {
    for (let poll = 0; poll < 5; poll += 1) {
      await world.hub.pollAll();
    }
    await world.hub.idle();
  });
  assert.equal(lost.length, 1, lost.join('\n'));
  assert.match(lost[0], /\[INFO\].*Mitsubishi Living Room no longer answers at 192\.0\.2\.10/);

  unit.online = true;
  const back = await capture(t, async () => {
    await world.hub.pollAll();
    await world.hub.pollAll();
  });
  assert.equal(back.length, 1, back.join('\n'));
  assert.match(back[0], /\[INFO\].*Mitsubishi Living Room answers at 192\.0\.2\.10/);
});

test('logs: a bug in a background task is logged with its stack, not hidden', async (t) => {
  const world = await createdWorld(t);
  t.mock.method(world.hub, 'publishTransports', async () => {
    throw new RangeError('a bug');
  });
  const lines = await capture(t, async () => {
    await world.hub.track(world.hub.rediscover());
  });
  const text = lines.join('\n');
  assert.match(text, /\[ERROR\].*Background task failed/);
  assert.match(text, /RangeError: a bug\n\s+at /);
});

test('polling: the hub reads by its own timer, without any onPoll', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const unit = new FakeKumo(SENSOR, '192.0.2.10');
  const world = await createdWorld(t, { units: [unit], timers: true });
  const polls = t.mock.method(world.hub, 'onPoll');
  const reads = unit.requests.length;

  unit.status.spHeat = 19;
  t.mock.timers.tick(29_000);
  await world.hub.idle();
  assert.equal(unit.requests.length, reads, 'not before the interval (30 s by default)');
  t.mock.timers.tick(1_000);
  await world.hub.idle();
  assert.ok(unit.requests.length > reads);
  assert.equal(lastState(world, unit, FEATURE_KEYS.TARGET), 19);
  assert.equal(polls.mock.callCount(), 0);
});
