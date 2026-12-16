# Mitsubishi Comfort (Kumo) for Gladys Assistant

Control **Mitsubishi Electric** heat pumps and air conditioners fitted with a
**Kumo Wi-Fi adapter** (PAC-USWHS002-WF and siblings; app Mitsubishi Comfort,
formerly Kumo Cloud) from [Gladys Assistant](https://gladysassistant.com),
over the local network. The integration speaks the local HTTP API of the
adapters, with the per-unit keys fetched once from the Kumo cloud or typed in.

> **Developed without the hardware: feedback welcome.** The integration was
> written from the protocol as implemented by
> [pykumo](https://github.com/dlarrick/pykumo) and tested against simulated
> adapters and a simulated Kumo cloud, not against a real heat pump. Please
> report what works and what does not in the
> [issues](https://github.com/guim31/gladys-mitsubishi-comfort/issues).

Looking for something else? Mitsubishi **Heavy Industries** units with a
WF-RAC module: [gladys-mitsubishi-wfrac](https://github.com/LM1LC3N7/gladys-mitsubishi-wfrac).
European units with a **MELCloud** adapter: a MELCloud integration (cloud).

## Features

- **Local control** of each indoor unit: one Gladys device per unit, in the
  air-conditioning category: on/off, mode (auto, cooling, heating, drying, fan
  — the ones the unit offers), setpoint within the unit's limits, fan speed,
  vane direction (auto, swing, five positions), room temperature, and humidity
  with a Kumo wireless sensor or an MHK2 thermostat.
- **Keys**: fetched once from the Kumo cloud with the Mitsubishi Comfort
  account (the "v3" API, as pykumo 0.5 does: login, sites and zones, crypto
  serial, then the unit passwords over the cloud's Socket.IO channel), and
  kept in `/data`; or typed in as `IP,password,cryptoSerial`. After that,
  nothing goes through the cloud.
- Changes made with the remote control, a thermostat or the app reach Gladys
  within the refresh interval (30 s by default, 15 to 60). A unit that stops
  answering is shown unreachable.
- A **dashboard widget** with every unit at a glance (and a filter to clean)
  and a "Turn all off" button that can be hidden.
- Two **scene triggers** (changed outside Gladys; filter needs cleaning) and
  two **scene actions** (start with mode, setpoint and fan speed in one
  request; turn off every unit).
- Texts in English, French, German and Spanish.

## Requirements

- Gladys Assistant **5.1.0** or later.
- Units connected to the Wi-Fi with the Mitsubishi Comfort app, on the network
  of Gladys, each adapter at a known (preferably fixed) IP address: the cloud
  does not know the local addresses.
- The Mitsubishi Comfort account, or the unit keys.

## Installation

In Gladys, open **Integrations**, then **Install from GitHub**, and enter the
address of this repository:

```
https://github.com/guim31/gladys-mitsubishi-comfort
```

Fill in the configuration (adapter addresses, then account or keys), then
open the **Discovery** tab and add the units. The [documentation](docs/en.md)
details the options, the widget and the scenes ([français](docs/fr.md),
[Deutsch](docs/de.md), [español](docs/es.md)).

## How it works

- **Protocol**: `PUT http://<adapter>/api?m=<token>` with a JSON body such as
  `{"c":{"indoorUnit":{"status":{}}}}` (an empty object reads, a value
  writes). The token is a SHA-256 over a fixed block mixing a constant, the
  SHA-256 of the unit password and the body, and bytes of the unit's crypto
  serial (port of pykumo's `_token`, checked against vectors computed with
  pykumo itself).
- **Gentle with the adapters**: one request at a time per adapter, a short gap
  between two, `Connection: close`; transport errors retried once, the
  adapter's transient errors (`serializer_error`, `__no_memory`) a few times,
  then read attribute by attribute, as pykumo does.
- **Matching**: each typed address is tried with the candidate keys (typed,
  known, from the cloud) until the adapter accepts one; the unit is then
  identified by its adapter serial, so a new address keeps its Gladys device.
- **Polling**: the adapters never push. A probe reads everything once
  (identity, profile, installer settings, sensors, MHK2); a poll reads the
  unit status, plus the sensor or MHK2 humidity when there is one. The
  integration polls the units added to Gladys by its own timer; the devices
  are published with `should_poll` and a one-minute `poll_frequency` as a
  fallback (GladysAssistant/Gladys#3198). Only changes are published, and
  every value again every 6 hours.

## Checked, and what was not

Checked:

- the request signature against vectors computed by pykumo itself;
- the whole integration against the fake Gladys of the SDK, simulated Kumo
  adapters (real HTTP servers checking the signature: a wall unit with sensor,
  a cooling-only 4-speed unit, a ducted unit with MHK2 in auto mode; a wrong
  key, an adapter short of memory, off or silent) and a simulated Kumo cloud
  (login, zones, Socket.IO session with a pinned cookie);
- every device against the rules of the Gladys core, in the four languages;
- the Docker image in the Gladys sandbox constraints (read-only, 256 MB, no
  capabilities), against a simulated adapter on a Docker network.

Not checked, for want of hardware, account or Gladys instance:

- a real adapter: its exact answers to writes and errors, the field values of
  each firmware;
- the real Kumo cloud: the key retrieval follows pykumo 0.5, Mitsubishi can
  change it (the keys can always be typed in);
- the rendering of the widget and of the scene cards in Gladys.

## Limitations

- No automatic discovery: adapters are given by IP address.
- Kumo Station, schedules, external temperature source, MHK2 hold: not
  supported.
- Changes made outside Gladys are seen at the next reading.

## Development

```bash
npm ci
npm run format:check
npm run lint
npm test
npx -y github:GladysAssistant/integration-store --skip-image-check .
node scripts/fake-adapter.mjs ductless-sensor 8080   # a simulated adapter
```

## Credits

- [pykumo](https://github.com/dlarrick/pykumo) and
  [hass-kumo](https://github.com/dlarrick/hass-kumo) by Doug Larrick and
  contributors (MIT): the local protocol, the signature, the cloud key
  retrieval, the fan speed and mode quirks, and the shape of the test
  fixtures. The signature is a port of pykumo's `_token`.
- Cover: the Mitsubishi Electric logo from
  [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Mitsubishi_Electric_logo.svg)
  (public domain, trademark of its owner), shown in white.
- Built from the official
  [Gladys integration template](https://github.com/GladysAssistant/integration-template-js).

## Disclaimer

This project is not affiliated with, endorsed by or connected to Mitsubishi
Electric. Mitsubishi Electric, Kumo and Mitsubishi Comfort are trademarks of
their owners.

## License

[Apache License 2.0](LICENSE).
