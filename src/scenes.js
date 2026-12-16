// -----------------------------------------------------------------------------
// Scene action handlers (manifest `scene_actions`, Gladys 5.1+).
//
// Power, mode, setpoint and fan speed are already Gladys scene actions on the
// device features, one request each, and Kumo has no separate power: setting
// the mode while off only remembers it. `apply_settings` starts the unit in
// a mode, with its setpoint and fan speed, in one request. `turn_off_all`
// reaches every unit added to Gladys, including the ones added after the
// scene was written.
//
// The triggers are fired by the hub (src/hub.js), never as a consequence of
// these actions: a scene bound to `changed_outside_gladys` would loop.
// -----------------------------------------------------------------------------

import { AC_FAN_SPEED, AC_MODE } from './devices.js';
import { ActionFailure, errorText } from './texts.js';

// Option values of the manifest fields (permanent: stored in the scenes).
export const MODE_OPTIONS = {
  auto: AC_MODE.AUTO,
  cool: AC_MODE.COOLING,
  heat: AC_MODE.HEATING,
  dry: AC_MODE.DRYING,
  fan: AC_MODE.FAN,
};
export const FAN_OPTIONS = {
  auto: AC_FAN_SPEED.AUTO,
  low: AC_FAN_SPEED.LOW,
  medium_low: AC_FAN_SPEED.LOW_MID,
  medium: AC_FAN_SPEED.MID,
  medium_high: AC_FAN_SPEED.MID_HIGH,
  high: AC_FAN_SPEED.HIGH,
};

// The setpoint field bounds (integers: the number input has no step).
export const TARGET_FIELD = { min: 10, max: 31 };

function option(table, value) {
  if (!Object.hasOwn(table, value)) {
    throw new ActionFailure(errorText('value'));
  }
  return table[value];
}

const given = (value) => value !== undefined && value !== null && value !== '';

export const SCENE_ACTIONS = {
  async apply_settings(hub, { fields }) {
    const record = await hub.applySettings(fields.device, {
      mode: option(MODE_OPTIONS, fields.mode),
      target: fields.target_temperature,
      fan: given(fields.fan_speed) ? option(FAN_OPTIONS, fields.fan_speed) : null,
    });
    const indoor = record.status?.roomTemp;
    return typeof indoor === 'number' ? { indoor_temperature: indoor } : {};
  },

  async turn_off_all(hub) {
    return { count: await hub.turnOffAll() };
  },
};
