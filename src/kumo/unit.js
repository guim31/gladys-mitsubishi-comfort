// -----------------------------------------------------------------------------
// What the integration reads from one indoor unit, branch by branch (the
// queries and attribute lists of pykumo's `update_status`).
//
// A probe reads everything once (identity, capabilities, sensors); a poll
// then reads only what moves: the unit status, and the humidity of its
// wireless sensor or MHK2 thermostat when it has one.
// -----------------------------------------------------------------------------

export const STATUS_PATH = ['indoorUnit', 'status'];
export const STATUS_NEEDED = [
  'mode',
  'standby',
  'spHeat',
  'spCool',
  'roomTemp',
  'fanSpeed',
  'vaneDir',
  'filterDirty',
  'defrost',
];
const PROFILE_PATH = ['indoorUnit', 'profile'];
const PROFILE_NEEDED = [
  'numberOfFanSpeeds',
  'hasFanSpeedAuto',
  'hasVaneSwing',
  'hasModeDry',
  'hasModeHeat',
  'hasModeVent',
  'hasModeAuto',
  'hasVaneDir',
  'maximumSetPoints',
  'minimumSetPoints',
];
const ADAPTER_PATH = ['adapter', 'status'];
const ADAPTER_NEEDED = ['autoModePrevention', 'userHasModeDry', 'userHasModeHeat', 'name'];
const INFO_PATH = ['adapter', 'info'];
const INFO_NEEDED = ['serialNumber', 'firmwareVersion', 'macAddress'];
const MHK2_PATH = ['mhk2', 'status'];
const SENSOR_NEEDED = ['uuid', 'humidity', 'temperature', 'battery'];
export const POSSIBLE_SENSORS = 4;

const asObject = (value) =>
  value && typeof value === 'object' && !Array.isArray(value) ? value : null;

/** The humidity of the first sensor (or MHK2) that reports one, or null. */
export function humidityOf(sensors, mhk2) {
  for (const sensor of sensors ?? []) {
    if (typeof sensor?.humidity === 'number' && Number.isFinite(sensor.humidity)) {
      return sensor.humidity;
    }
  }
  const mhk2Humidity = asObject(mhk2)?.indoorHumid;
  return typeof mhk2Humidity === 'number' && Number.isFinite(mhk2Humidity) ? mhk2Humidity : null;
}

/** The wireless sensors paired with the unit (until the first empty slot). */
async function readSensors(client, host, credentials) {
  const sensors = [];
  for (let index = 0; index < POSSIBLE_SENSORS; index += 1) {
    const sensor = asObject(
      await client.read(host, credentials, ['sensors', String(index)], SENSOR_NEEDED),
    );
    if (!sensor?.uuid) {
      break;
    }
    sensors.push({ ...sensor, index });
  }
  return sensors;
}

/** The MHK2 thermostat status, or null when there is none (it is optional). */
async function readMhk2(client, host, credentials) {
  try {
    return asObject(await client.read(host, credentials, MHK2_PATH));
  } catch (err) {
    if (err.kind === 'unreachable' || err.kind === 'auth') {
      throw err;
    }
    return null;
  }
}

/**
 * Everything about a unit: `{ info, status, profile, adapter, sensors, mhk2 }`.
 * Fails with the client's KumoError (unreachable, auth...).
 */
export async function probeUnit(client, host, credentials) {
  // A single attempt: a refused key is the answer when trying candidate keys.
  const status = asObject(
    await client.read(host, credentials, STATUS_PATH, STATUS_NEEDED, { attempts: 1 }),
  );
  if (!status || typeof status.mode !== 'string') {
    const error = new Error('The adapter does not report an indoor unit status');
    error.kind = 'malformed';
    throw error;
  }
  // null (not {}) when unreadable: the caller tells "no serial" from "not read".
  const info = await client.read(host, credentials, INFO_PATH, INFO_NEEDED).then(
    (value) => asObject(value) ?? {},
    (err) => {
      if (err.kind === 'unreachable' || err.kind === 'auth') {
        throw err;
      }
      return null;
    },
  );
  const profile =
    asObject(await client.read(host, credentials, PROFILE_PATH, PROFILE_NEEDED)) ?? {};
  const adapter = asObject(
    await client.read(host, credentials, ADAPTER_PATH, ADAPTER_NEEDED).catch((err) => {
      if (err.kind === 'unreachable' || err.kind === 'auth') {
        throw err;
      }
      return null;
    }),
  );
  const sensors = await readSensors(client, host, credentials);
  const mhk2 = await readMhk2(client, host, credentials);
  return { info, status, profile, adapter, sensors, mhk2 };
}

/**
 * What a poll reads: `{ status, humidity }`, the humidity only when the
 * unit has a source for it.
 * @param {object} caps capabilities of the unit (src/devices.js)
 */
export async function readUnit(client, host, credentials, caps) {
  const status = asObject(await client.read(host, credentials, STATUS_PATH, STATUS_NEEDED));
  if (!status || typeof status.mode !== 'string') {
    const error = new Error('The adapter does not report an indoor unit status');
    error.kind = 'malformed';
    throw error;
  }
  let humidity = null;
  try {
    if (caps.humiditySource === 'sensor') {
      const sensor = asObject(
        await client.read(
          host,
          credentials,
          ['sensors', String(caps.sensorIndex ?? 0)],
          SENSOR_NEEDED,
        ),
      );
      humidity = humidityOf(sensor ? [sensor] : [], null);
    } else if (caps.humiditySource === 'mhk2') {
      humidity = humidityOf([], await readMhk2(client, host, credentials));
    }
  } catch (err) {
    if (err.kind === 'unreachable' || err.kind === 'auth') {
      throw err;
    }
    // A sensor read the adapter cannot serve: keep the good status.
  }
  return { status, humidity };
}
