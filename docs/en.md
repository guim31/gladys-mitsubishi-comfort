# Mitsubishi Comfort (Kumo)

Control your **Mitsubishi Electric** heat pumps and air conditioners fitted
with a **Kumo Wi-Fi adapter** (PAC-USWHS002-WF and siblings, set up in the
**Mitsubishi Comfort** app, formerly **Kumo Cloud**, mostly sold in North
America) from Gladys, over your local network: on and off, mode, setpoint, fan
speed, vane direction, room temperature and humidity. It comes with a
dashboard widget, two scene triggers and two scene actions.

Gladys talks to each indoor unit directly, through the local API of its
adapter. Each unit has its own key: the integration can fetch the keys once
from the Kumo cloud with your Mitsubishi Comfort account, or you can type them
in. After that, everything stays on your network.

> **Developed without the hardware: feedback welcome.** This integration was
> built from the protocol as implemented by the open-source pykumo library and
> tested against simulated adapters and a simulated Kumo cloud, not against a
> real heat pump. If something does not work as described, please say so on
> the [Gladys forum](https://community.gladysassistant.com) or in the
> [issues](https://github.com/guim31/gladys-mitsubishi-comfort/issues). This
> integration is not affiliated with Mitsubishi Electric.

Not the right integration? Mitsubishi **Heavy Industries** units with a WF-RAC
module use another protocol (integration `gladys-mitsubishi-wfrac`), and
European units with a **MELCloud** adapter go through the MELCloud cloud.

## What you need

- Gladys Assistant 5.1.0 or later.
- Indoor units with a Kumo Wi-Fi adapter, already connected to your Wi-Fi with
  the Mitsubishi Comfort app, on the same network as Gladys.
- The IP address of each adapter (in your router's list of connected devices).
  Give each one a fixed address (DHCP reservation): the cloud does not know the
  local addresses, so the integration only looks where you tell it.
- Either your **Mitsubishi Comfort account** (email and password), used only
  to fetch the unit keys, or the keys themselves.

## Set up

1. Install the integration from the Gladys catalog.
2. In its **Configuration** tab, enter the **IP addresses of the Kumo
   adapters**, separated by commas.
3. Enter your **Mitsubishi Comfort account** (email and password). At the
   first start, the integration logs in to the Kumo cloud, gets the key of
   every unit of the account, keeps them under `/data`, and tries each address
   with them. It asks the cloud again only when you run **Search for indoor
   units**, or when a unit refuses its key (at most every 6 hours).
4. Without an account, fill **Unit keys (instead of the account)** with one
   entry per unit: `IP,password,cryptoSerial`, the base64 password and the hex
   crypto serial found in the `kumo_cfg.json` file of pykumo or hass-kumo.
   Separate the entries with semicolons.
5. Choose the **Refresh interval** (30 seconds by default) and the **Language
   of the device names**, then save.
6. Open the **Discovery** tab and add the indoor units you want in Gladys.

**Search for indoor units** fetches the keys again (when an account is set),
tries every address and reports, in green, the units that answer, or, in red,
why none does: an address that does not answer, an adapter that refuses every
key, an account refused by the cloud.

If the Kumo cloud changes again and the keys can no longer be fetched, the
integration says so; the units already found keep working, and the keys typed
by hand always work.

## The Gladys devices

One device per indoor unit, named after the unit (as named in the app), for
example "Mitsubishi Living Room":

| Feature            | What it does                                                         |
| ------------------ | -------------------------------------------------------------------- |
| Air conditioner    | On and off                                                           |
| Mode               | Auto, Cooling, Heating, Drying, Fan — only the modes the unit offers |
| Target temperature | The setpoint of the current mode, from the unit's limits (°C)        |
| Room temperature   | The temperature measured by the unit                                 |
| Humidity           | Only with a Kumo wireless sensor or an MHK2 thermostat               |
| Fan speed          | Low to High, and Auto when the unit has it                           |
| Vane direction     | Auto, Swing (when available) and five positions, top to bottom       |

How it maps the unit:

- A Kumo unit has no separate power switch: "off" is one of its modes.
  Turning the device on restores the last mode. A **mode chosen while the unit
  is off is remembered** and used at the next "on": it does not start the unit.
- The unit keeps one setpoint for heating and one for cooling. The **Target
  temperature** is the one of the current mode (cooling and drying use the
  cooling one). In **Auto**, it shows the middle of the two, and changing it
  moves both, keeping their gap.
- Setpoints are rounded to 0.5 °C and kept within the limits of the unit.

The units are read every 30 seconds (configurable): changes made with the
remote control, a thermostat or the Comfort app appear in Gladys within that
time. A unit that stops answering shows as unreachable, and comes back by
itself.

## Dashboard widget

**Mitsubishi heat pumps** lists every indoor unit added to Gladys on one card,
with what it is doing (mode, setpoint, room temperature, a filter to clean, or
"Not answering"), and a **Turn all off** button. The button can be hidden in
the widget settings.

## Scenes

### Triggers

**Indoor unit changed outside Gladys** fires when someone turns a unit on or
off, or changes its mode or setpoint, with the remote control, a thermostat or
the Comfort app. Commands sent by Gladys never fire it. Filters: the indoor
unit, and the **Change** (**Turned on**, **Turned off**, **Mode or setpoint
changed**). Variables: `change`, `power` (`on`, `off`), `mode` (`auto`,
`cool`, `heat`, `dry`, `fan`), `target_temperature`, `indoor_temperature`.

**Filter needs cleaning** fires once when a unit starts reporting that its
filter needs cleaning (not at the start of the integration if the warning was
already there).

### Actions

**Start with settings** starts a unit in a mode, and optionally with a setpoint
(10 to 31 °C) and a fan speed, in a single request. Output: the room
temperature.

**Turn off every indoor unit** turns off every unit added to Gladys that is on,
including the units added after the scene was written. Output: how many were
turned off. A unit shown unreachable is skipped. It fails (in red) when no unit is in Gladys yet.

### Scene ideas

- Leaving home: **Turn off every indoor unit**.
- Coming home on a hot day: **Start with settings**, Cooling at 24 °C.
- **Filter needs cleaning**: send yourself a message.
- **Indoor unit changed outside Gladys** with **Turned on** while a window is
  open: send a reminder.

## Troubleshooting

- **"No answer from …"**: check the address, that the unit is powered, and
  that the adapter is on the Wi-Fi (its LED, the Comfort app).
- **"No valid key for …"**: the adapter answers but refuses every key. Enter
  your account (or check it), then run **Search for indoor units**; with typed
  keys, check the entry of that address.
- **The adapter is out of memory** (`serializer_error`, `__no_memory`): Kumo
  adapters are small, and some get stuck. Power-cycle the indoor unit (at the
  breaker). Avoid a refresh interval shorter than 30 seconds, and other tools
  polling the same adapters.
- **The account is refused**: check the email and password in the Mitsubishi
  Comfort app.
- For more details, set `LOG_LEVEL=debug` in the container; keys and passwords
  are never written in the logs.

## Limits

- Developed without the hardware: the behaviour of real adapters (answers,
  delays, errors) may differ from the simulated ones.
- The key retrieval follows the Kumo cloud API used by pykumo; Mitsubishi can
  change it at any time. The control itself is local and does not depend on it.
- No automatic discovery: the adapters must be given by their IP address.
- Not supported: Kumo Station, schedules, external temperature source, MHK2
  hold, vane on a second axis.
- Polling only: a change made elsewhere appears at the next reading.
- Fahrenheit: the adapter works in Celsius; Gladys converts for display.

Credits: protocol from [pykumo](https://github.com/dlarrick/pykumo) and
[hass-kumo](https://github.com/dlarrick/hass-kumo) by Doug Larrick and
contributors (MIT). Mitsubishi Electric, Kumo and Mitsubishi Comfort are
trademarks of their owners.
