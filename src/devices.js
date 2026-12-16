// -----------------------------------------------------------------------------
// From a Kumo indoor unit to a Gladys device, and back.
//
// One Gladys device per indoor unit, keyed on the adapter serial, in the
// `air-conditioning` category of Gladys (on/off, mode, setpoint, fan speed,
// vane), with the room temperature, and the humidity when a wireless sensor
// or an MHK2 thermostat reports it.
//
// Kumo has no power switch: "off" is one of its modes. The device keeps the
// Gladys model (power + mode): turning on restores the last mode, and a mode
// chosen while the unit is off is remembered for the next "on" instead of
// starting it. Kumo also keeps one setpoint per side (`spHeat`, `spCool`):
// the Gladys setpoint is the one of the current mode; in auto mode, it is the
// middle of the two, and moving it moves both, keeping their gap.
//
// Feature keys are part of the external ids: permanent.
// -----------------------------------------------------------------------------

import {
  DEVICE_FEATURE_CATEGORIES as CATEGORIES,
  DEVICE_FEATURE_TYPES as TYPES,
  DEVICE_FEATURE_UNITS as UNITS,
  DEVICE_POLL_FREQUENCIES,
} from '@gladysassistant/integration-sdk';
import { humidityOf } from './kumo/unit.js';

export const DEVICE_TYPE = 'kumo';

export const FEATURE_KEYS = {
  POWER: 'power',
  MODE: 'mode',
  TARGET: 'target-temperature',
  INDOOR: 'indoor-temperature',
  HUMIDITY: 'humidity',
  FAN: 'fan-speed',
  VANE: 'vane',
};

// Gladys values (server/utils/constants.js of the core: AC_MODE,
// AC_FAN_SPEED, AC_SWING_*), mirrored here: the SDK does not export them.
export const AC_MODE = { AUTO: 0, COOLING: 1, HEATING: 2, DRYING: 3, FAN: 4 };
export const AC_FAN_SPEED = { AUTO: 0, LOW: 1, LOW_MID: 2, MID: 3, MID_HIGH: 4, HIGH: 5 };

// Kumo modes, as the adapter names them (the adapter may also report
// `autoHeat` / `autoCool`: auto mode, currently heating or cooling).
export const KUMO_MODES = {
  OFF: 'off',
  AUTO: 'auto',
  COOL: 'cool',
  HEAT: 'heat',
  DRY: 'dry',
  VENT: 'vent',
};
const KUMO_MODE_OF_GLADYS = {
  [AC_MODE.AUTO]: KUMO_MODES.AUTO,
  [AC_MODE.COOLING]: KUMO_MODES.COOL,
  [AC_MODE.HEATING]: KUMO_MODES.HEAT,
  [AC_MODE.DRYING]: KUMO_MODES.DRY,
  [AC_MODE.FAN]: KUMO_MODES.VENT,
};
const GLADYS_MODE_OF_KUMO = Object.fromEntries(
  Object.entries(KUMO_MODE_OF_GLADYS).map(([gladys, kumo]) => [kumo, Number(gladys)]),
);

// Mode names, as words for the scene trigger variables.
export const MODE_WORDS = {
  [AC_MODE.AUTO]: 'auto',
  [AC_MODE.COOLING]: 'cool',
  [AC_MODE.HEATING]: 'heat',
  [AC_MODE.DRYING]: 'dry',
  [AC_MODE.FAN]: 'fan',
};

// Fan speeds by name: a 5-speed unit has superQuiet..superPowerful, a 4-speed
// one quiet, Low (capital L), powerful, superPowerful (pykumo
// `get_fan_speeds`). Matched by name, the same word gets the same Gladys speed.
const FAN_OF_KUMO = {
  superquiet: AC_FAN_SPEED.LOW,
  quiet: AC_FAN_SPEED.LOW_MID,
  low: AC_FAN_SPEED.MID,
  powerful: AC_FAN_SPEED.MID_HIGH,
  superpowerful: AC_FAN_SPEED.HIGH,
  auto: AC_FAN_SPEED.AUTO,
};
const FIVE_SPEEDS = ['superQuiet', 'quiet', 'low', 'powerful', 'superPowerful'];
const FOUR_SPEEDS = ['quiet', 'Low', 'powerful', 'superPowerful'];

// Vane directions, top to bottom: Gladys 0 (default), 1 (swing), 2-6 (positions 1-5).
const VANE_POSITIONS = ['horizontal', 'midhorizontal', 'midpoint', 'midvertical', 'vertical'];
const VANE_OF_KUMO = {
  auto: 0,
  swing: 1,
  ...Object.fromEntries(VANE_POSITIONS.map((name, index) => [name, index + 2])),
};

// Setpoint bounds when the unit profile does not give them (°C).
const DEFAULT_BOUNDS = { heat: [10, 31], cool: [16, 31], auto: [16, 31] };
// Gap kept between the two setpoints in auto mode when the unit has none.
const DEFAULT_AUTO_GAP = 2;

// Device, feature and option names: frozen when the user creates the device,
// written in the language chosen in the configuration at that moment.
export const NAMES = {
  en: {
    power: 'Air conditioner',
    mode: 'Mode',
    'target-temperature': 'Target temperature',
    'indoor-temperature': 'Room temperature',
    humidity: 'Humidity',
    'fan-speed': 'Fan speed',
    vane: 'Vane direction',
    modeAuto: 'Auto',
    modeCool: 'Cooling',
    modeHeat: 'Heating',
    modeDry: 'Drying',
    modeFan: 'Fan',
    fanAuto: 'Auto',
    fanLow: 'Low',
    fanLowMid: 'Medium-low',
    fanMid: 'Medium',
    fanMidHigh: 'Medium-high',
    fanHigh: 'High',
    vaneAuto: 'Auto',
    vaneSwing: 'Swing',
    vanePosition: 'Position',
  },
  fr: {
    power: 'Climatiseur',
    mode: 'Mode',
    'target-temperature': 'Température de consigne',
    'indoor-temperature': 'Température ambiante',
    humidity: 'Humidité',
    'fan-speed': 'Vitesse de ventilation',
    vane: 'Orientation du volet',
    modeAuto: 'Auto',
    modeCool: 'Froid',
    modeHeat: 'Chaud',
    modeDry: 'Déshumidification',
    modeFan: 'Ventilation',
    fanAuto: 'Auto',
    fanLow: 'Basse',
    fanLowMid: 'Moyenne-basse',
    fanMid: 'Moyenne',
    fanMidHigh: 'Moyenne-haute',
    fanHigh: 'Haute',
    vaneAuto: 'Auto',
    vaneSwing: 'Balayage',
    vanePosition: 'Position',
  },
  de: {
    power: 'Klimagerät',
    mode: 'Modus',
    'target-temperature': 'Solltemperatur',
    'indoor-temperature': 'Raumtemperatur',
    humidity: 'Luftfeuchtigkeit',
    'fan-speed': 'Lüftergeschwindigkeit',
    vane: 'Lamellenrichtung',
    modeAuto: 'Auto',
    modeCool: 'Kühlen',
    modeHeat: 'Heizen',
    modeDry: 'Entfeuchten',
    modeFan: 'Lüften',
    fanAuto: 'Auto',
    fanLow: 'Niedrig',
    fanLowMid: 'Mittel-niedrig',
    fanMid: 'Mittel',
    fanMidHigh: 'Mittel-hoch',
    fanHigh: 'Hoch',
    vaneAuto: 'Auto',
    vaneSwing: 'Schwenken',
    vanePosition: 'Position',
  },
  es: {
    power: 'Aire acondicionado',
    mode: 'Modo',
    'target-temperature': 'Temperatura objetivo',
    'indoor-temperature': 'Temperatura ambiente',
    humidity: 'Humedad',
    'fan-speed': 'Velocidad del ventilador',
    vane: 'Dirección de la lama',
    modeAuto: 'Auto',
    modeCool: 'Frío',
    modeHeat: 'Calor',
    modeDry: 'Deshumidificación',
    modeFan: 'Ventilación',
    fanAuto: 'Auto',
    fanLow: 'Baja',
    fanLowMid: 'Media-baja',
    fanMid: 'Media',
    fanMidHigh: 'Media-alta',
    fanHigh: 'Alta',
    vaneAuto: 'Auto',
    vaneSwing: 'Oscilación',
    vanePosition: 'Posición',
  },
};

export const namesFor = (language) => NAMES[language] ?? NAMES.en;

/** External ids of the Gladys device of a unit. */
export const deviceIds = (gladys, serial) => gladys.externalIds(DEVICE_TYPE, serial);

/** Default name: "Mitsubishi <name of the unit>", or the end of its serial. */
export function deviceName(record) {
  const given = typeof record.name === 'string' ? record.name.trim() : '';
  return `Mitsubishi ${given ? given.slice(0, 40) : String(record.serial).slice(-6)}`;
}

const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const options = (labels) =>
  labels.map(([value, label], index) => ({ value, label, sort_order: index }));

function bounds(profile) {
  const result = {};
  for (const side of ['heat', 'cool', 'auto']) {
    const min = profile?.minimumSetPoints?.[side];
    const max = profile?.maximumSetPoints?.[side];
    const [defaultMin, defaultMax] = DEFAULT_BOUNDS[side];
    const low = isNumber(min) ? min : defaultMin;
    const high = isNumber(max) ? max : defaultMax;
    result[side] = low <= high ? [low, high] : [defaultMin, defaultMax];
  }
  return result;
}

/**
 * What a unit can do, from a probe (src/kumo/unit.js), as pykumo reads it:
 * the profile, corrected by the installer settings of the adapter. A
 * humidity source, once seen, stays (a feature is never withdrawn).
 * @param {object} probe `{ profile, adapter, sensors, mhk2 }`
 * @param {object} [previous] capabilities known so far
 */
export function capabilitiesOf(probe, previous = {}) {
  const profile = probe?.profile ?? {};
  // null when the installer settings could not be read: the profile alone then.
  const adapter = probe?.adapter ?? null;
  const setpoints = bounds(profile);
  const autoSetpoints =
    'auto' in (profile.maximumSetPoints ?? {}) || 'auto' in (profile.minimumSetPoints ?? {});
  const caps = {
    // pykumo: heat and dry need the installer's consent too (a missing value
    // is a no), auto is allowed unless the installer prevents it, and even
    // then when the profile has auto setpoints.
    heat: profile.hasModeHeat === true && (adapter ? adapter.userHasModeHeat === true : true),
    dry: profile.hasModeDry === true && (adapter ? adapter.userHasModeDry === true : true),
    vent: profile.hasModeVent === true,
    auto: adapter
      ? adapter.autoModePrevention !== true || autoSetpoints
      : profile.hasModeAuto === true || autoSetpoints,
    fanSpeeds: profile.numberOfFanSpeeds === 4 ? 4 : 5,
    fanAuto: profile.hasFanSpeedAuto === true,
    vane: profile.hasVaneDir === true,
    swing: profile.hasVaneSwing === true,
    setpoints,
    humiditySource: previous.humiditySource ?? null,
    sensorIndex: previous.sensorIndex ?? null,
  };
  const sensor = (probe?.sensors ?? []).find((entry) => isNumber(entry?.humidity));
  if (sensor) {
    caps.humiditySource = 'sensor';
    caps.sensorIndex = sensor.index ?? 0;
  } else if (!caps.humiditySource && humidityOf([], probe?.mhk2) !== null) {
    caps.humiditySource = 'mhk2';
  }
  return caps;
}

/** The structure-relevant part of the capabilities (what changes the features). */
export const structureOf = (caps) =>
  JSON.stringify([caps.humiditySource !== null, caps.vane, featureBounds(caps)]);

/** Overall setpoint range of the feature (°C). */
export function featureBounds(caps) {
  const sides = Object.values(caps.setpoints ?? DEFAULT_BOUNDS);
  return [Math.min(...sides.map(([low]) => low)), Math.max(...sides.map(([, high]) => high))];
}

/** Gladys modes a unit offers. */
export function supportedModes(caps) {
  return [
    ...(caps.auto ? [AC_MODE.AUTO] : []),
    AC_MODE.COOLING,
    ...(caps.heat ? [AC_MODE.HEATING] : []),
    ...(caps.dry ? [AC_MODE.DRYING] : []),
    ...(caps.vent ? [AC_MODE.FAN] : []),
  ];
}

export function modeOptions(caps, language) {
  const n = namesFor(language);
  const label = {
    [AC_MODE.AUTO]: n.modeAuto,
    [AC_MODE.COOLING]: n.modeCool,
    [AC_MODE.HEATING]: n.modeHeat,
    [AC_MODE.DRYING]: n.modeDry,
    [AC_MODE.FAN]: n.modeFan,
  };
  return options(supportedModes(caps).map((mode) => [mode, label[mode]]));
}

/** Kumo fan speed names of a unit. */
export const kumoFanSpeeds = (caps) => [
  ...(caps.fanSpeeds === 4 ? FOUR_SPEEDS : FIVE_SPEEDS),
  ...(caps.fanAuto ? ['auto'] : []),
];

export function fanOptions(caps, language) {
  const n = namesFor(language);
  const label = {
    [AC_FAN_SPEED.AUTO]: n.fanAuto,
    [AC_FAN_SPEED.LOW]: n.fanLow,
    [AC_FAN_SPEED.LOW_MID]: n.fanLowMid,
    [AC_FAN_SPEED.MID]: n.fanMid,
    [AC_FAN_SPEED.MID_HIGH]: n.fanMidHigh,
    [AC_FAN_SPEED.HIGH]: n.fanHigh,
  };
  return options(
    kumoFanSpeeds(caps)
      .map((name) => FAN_OF_KUMO[name.toLowerCase()])
      .sort((a, b) => a - b)
      .map((value) => [value, label[value]]),
  );
}

export function vaneOptions(caps, language) {
  const n = namesFor(language);
  return options([
    [0, n.vaneAuto],
    ...(caps.swing ? [[1, n.vaneSwing]] : []),
    ...VANE_POSITIONS.map((_, index) => [index + 2, `${n.vanePosition} ${index + 1}`]),
  ]);
}

/**
 * Feature specs of a unit, in publication order.
 * @param {object} caps capabilitiesOf() of the unit
 * @param {string} language
 */
export function featureSpecs(caps, language) {
  const names = namesFor(language);
  const AC = TYPES.AIR_CONDITIONING;
  const [targetMin, targetMax] = featureBounds(caps);
  const specs = [
    {
      key: FEATURE_KEYS.POWER,
      category: CATEGORIES.AIR_CONDITIONING,
      type: AC.BINARY,
      min: 0,
      max: 1,
      history: true,
    },
    {
      key: FEATURE_KEYS.MODE,
      category: CATEGORIES.AIR_CONDITIONING,
      type: AC.MODE,
      min: 0,
      max: 4,
      history: true,
      supported_options: modeOptions(caps, language),
    },
    {
      key: FEATURE_KEYS.TARGET,
      category: CATEGORIES.AIR_CONDITIONING,
      type: AC.TARGET_TEMPERATURE,
      unit: UNITS.CELSIUS,
      min: targetMin,
      max: targetMax,
      history: true,
    },
    {
      key: FEATURE_KEYS.INDOOR,
      category: CATEGORIES.TEMPERATURE_SENSOR,
      type: TYPES.SENSOR.DECIMAL,
      unit: UNITS.CELSIUS,
      min: -10,
      max: 50,
      read_only: true,
      history: true,
    },
  ];
  if (caps.humiditySource) {
    specs.push({
      key: FEATURE_KEYS.HUMIDITY,
      category: CATEGORIES.HUMIDITY_SENSOR,
      type: TYPES.SENSOR.DECIMAL,
      unit: UNITS.PERCENT,
      min: 0,
      max: 100,
      read_only: true,
      history: true,
    });
  }
  specs.push({
    key: FEATURE_KEYS.FAN,
    category: CATEGORIES.AIR_CONDITIONING,
    type: AC.FAN_SPEED,
    min: 0,
    max: 5,
    history: false,
    supported_options: fanOptions(caps, language),
  });
  if (caps.vane) {
    specs.push({
      key: FEATURE_KEYS.VANE,
      category: CATEGORIES.AIR_CONDITIONING,
      type: AC.SWING_VERTICAL,
      min: 0,
      max: 6,
      history: false,
      supported_options: vaneOptions(caps, language),
    });
  }
  return specs.map((spec) => ({ ...spec, name: names[spec.key] }));
}

/** Discovery payload of one unit. */
export function buildDevice(gladys, record, language) {
  const ids = deviceIds(gladys, record.serial);
  return {
    name: deviceName(record),
    external_id: ids.device,
    model: 'Mitsubishi Electric (Kumo)',
    // The container reads every unit itself (src/hub.js); the core's poll
    // is a fallback, once a minute, skipped while the timer runs.
    should_poll: true,
    poll_frequency: DEVICE_POLL_FREQUENCIES.EVERY_MINUTES,
    params: [
      { name: 'IP_ADDRESS', value: record.host },
      { name: 'SERIAL_NUMBER', value: record.serial },
      ...(record.firmware ? [{ name: 'FIRMWARE', value: record.firmware }] : []),
    ],
    features: featureSpecs(record.caps, language).map((spec) => {
      const feature = {
        name: spec.name,
        external_id: ids.feature(spec.key),
        category: spec.category,
        type: spec.type,
        min: spec.min,
        max: spec.max,
        read_only: spec.read_only === true,
        has_feedback: true,
        keep_history: spec.history,
      };
      if (spec.unit) {
        feature.unit = spec.unit;
      }
      if (spec.supported_options) {
        feature.supported_options = spec.supported_options;
      }
      return feature;
    }),
  };
}

/** `auto` for `autoHeat` / `autoCool`, the mode itself otherwise, null if unknown. */
export function baseMode(kumoMode) {
  if (typeof kumoMode !== 'string') {
    return null;
  }
  if (kumoMode.startsWith('auto')) {
    return KUMO_MODES.AUTO;
  }
  return Object.values(KUMO_MODES).includes(kumoMode) ? kumoMode : null;
}

export const isOn = (status) => {
  const mode = baseMode(status?.mode);
  return mode === null ? null : mode !== KUMO_MODES.OFF;
};

/** Gladys mode of a Kumo mode, or null (off, unknown). */
export const gladysMode = (kumoMode) => GLADYS_MODE_OF_KUMO[baseMode(kumoMode)] ?? null;

/** The mode the setpoint and the next "on" refer to: the current one, or the remembered one. */
export function effectiveMode(record) {
  const mode = baseMode(record.status?.mode);
  if (mode && mode !== KUMO_MODES.OFF) {
    return mode;
  }
  return record.lastMode ?? null;
}

const round = (value, step) => Math.round(value / step) * step;
const tenth = (value) => Math.round(value * 10) / 10;

/** The Gladys setpoint of a unit, for its current (or remembered) mode, or null. */
export function targetOf(record) {
  const status = record.status ?? {};
  switch (effectiveMode(record)) {
    case KUMO_MODES.HEAT:
      return isNumber(status.spHeat) ? status.spHeat : null;
    case KUMO_MODES.COOL:
    case KUMO_MODES.DRY:
      return isNumber(status.spCool) ? status.spCool : null;
    case KUMO_MODES.AUTO:
      if (isNumber(status.spHeat) && isNumber(status.spCool)) {
        return tenth((status.spHeat + status.spCool) / 2);
      }
      return null;
    default:
      return null;
  }
}

/**
 * Feature values of a unit, by feature key: only what its last reading told.
 * @param {object} record a hub record (`status`, `humidity`, `caps`, `lastMode`)
 */
export function deviceValues(record) {
  const status = record.status ?? {};
  const values = {};
  const on = isOn(status);
  if (on !== null) {
    values[FEATURE_KEYS.POWER] = on ? 1 : 0;
  }
  const mode = GLADYS_MODE_OF_KUMO[effectiveMode(record)];
  if (mode !== undefined) {
    values[FEATURE_KEYS.MODE] = mode;
  }
  const target = targetOf(record);
  if (target !== null) {
    values[FEATURE_KEYS.TARGET] = target;
  }
  if (isNumber(status.roomTemp)) {
    values[FEATURE_KEYS.INDOOR] = status.roomTemp;
  }
  if (record.caps.humiditySource && isNumber(record.humidity)) {
    values[FEATURE_KEYS.HUMIDITY] = record.humidity;
  }
  const fan =
    typeof status.fanSpeed === 'string' ? FAN_OF_KUMO[status.fanSpeed.toLowerCase()] : undefined;
  if (fan !== undefined) {
    values[FEATURE_KEYS.FAN] = fan;
  }
  const vane = VANE_OF_KUMO[status.vaneDir];
  if (record.caps.vane && vane !== undefined) {
    values[FEATURE_KEYS.VANE] = vane;
  }
  return values;
}

/** An error the user sees, by key of ERROR_TEXT (src/texts.js). */
export class CommandError extends Error {
  constructor(key, detail = '') {
    super(`${key}${detail ? `: ${detail}` : ''}`);
    this.name = 'CommandError';
    this.key = key;
  }
}

const clamp = (value, [low, high]) => Math.min(high, Math.max(low, value));

/** Kumo mode of a Gladys mode the unit offers. */
export function kumoMode(caps, mode) {
  if (!supportedModes(caps).includes(mode)) {
    throw new CommandError('mode', String(mode));
  }
  return KUMO_MODE_OF_GLADYS[mode];
}

/** The mode "on" starts: the remembered one, or the first the unit offers. */
export function resumeMode(record) {
  const remembered = record.lastMode;
  if (remembered && remembered !== KUMO_MODES.OFF) {
    return remembered;
  }
  return KUMO_MODE_OF_GLADYS[supportedModes(record.caps)[0]];
}

/** The setpoint fields for `celsius` in `mode` (Kumo), within the unit bounds. */
export function targetCommand(record, mode, celsius) {
  if (!isNumber(celsius)) {
    throw new CommandError('value', String(celsius));
  }
  const { setpoints } = record.caps;
  const status = record.status ?? {};
  switch (mode) {
    case KUMO_MODES.HEAT:
      return { spHeat: clamp(round(celsius, 0.5), setpoints.heat) };
    case KUMO_MODES.AUTO: {
      // Both setpoints move together, keeping their gap, on the 0.5 °C grid
      // of the unit, within its auto limits.
      const gap =
        isNumber(status.spHeat) && isNumber(status.spCool) && status.spCool > status.spHeat
          ? Math.max(0.5, round(status.spCool - status.spHeat, 0.5))
          : DEFAULT_AUTO_GAP;
      const within = (side) => [
        Math.max(setpoints[side][0], setpoints.auto[0]),
        Math.min(setpoints[side][1], setpoints.auto[1]),
      ];
      const spHeat = clamp(round(celsius - gap / 2, 0.5), within('heat'));
      return { spHeat, spCool: clamp(spHeat + gap, within('cool')) };
    }
    default:
      // Cooling, drying, and the fan mode (where it waits for the next cooling).
      return { spCool: clamp(round(celsius, 0.5), setpoints.cool) };
  }
}

/** The `fanSpeed` field for a Gladys speed the unit offers. */
export function fanCommand(caps, speed) {
  const name = kumoFanSpeeds(caps).find((entry) => FAN_OF_KUMO[entry.toLowerCase()] === speed);
  if (!name) {
    throw new CommandError('value', String(speed));
  }
  return { fanSpeed: name };
}

/**
 * What a Gladys command does: `{ values }` to write in the unit status, and
 * `remember`, the mode kept for the next "on" (a mode chosen while off).
 * @param {object} record a hub record
 * @param {string} key feature key
 * @param {number|string} raw the value sent by Gladys
 */
export function commandFor(record, key, raw) {
  const value = Number(raw);
  if (!Number.isFinite(value)) {
    throw new CommandError('value', String(raw));
  }
  const integer = Math.round(value);
  const on = isOn(record.status) === true;
  switch (key) {
    case FEATURE_KEYS.POWER:
      return value > 0
        ? { values: { mode: resumeMode(record) } }
        : { values: { mode: KUMO_MODES.OFF } };
    case FEATURE_KEYS.MODE: {
      const mode = kumoMode(record.caps, integer);
      return on ? { values: { mode }, remember: mode } : { values: {}, remember: mode };
    }
    case FEATURE_KEYS.TARGET:
      return { values: targetCommand(record, effectiveMode(record) ?? KUMO_MODES.COOL, value) };
    case FEATURE_KEYS.FAN:
      return { values: fanCommand(record.caps, integer) };
    case FEATURE_KEYS.VANE: {
      const name = Object.keys(VANE_OF_KUMO).find((entry) => VANE_OF_KUMO[entry] === integer);
      if (!record.caps.vane || !name || (name === 'swing' && !record.caps.swing)) {
        throw new CommandError('value', String(raw));
      }
      return { values: { vaneDir: name } };
    }
    default:
      throw new CommandError('readOnly', String(key));
  }
}
