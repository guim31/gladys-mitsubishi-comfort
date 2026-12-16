# Changelog

All notable changes to this integration are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [semantic versioning](https://semver.org/).

Describe each change under `## [Unreleased]` as you make it. The Release
workflow moves that section under the version it ships, and the section becomes
the notes of the version's GitHub Release.

## [Unreleased]

## [1.0.0] - 2026-12-16

### Added

- Local control of Mitsubishi Electric indoor units with a Kumo Wi-Fi adapter
  (Mitsubishi Comfort app, formerly Kumo Cloud): one Gladys device per unit
  with on/off, mode, setpoint, fan speed, vane direction, room temperature,
  and humidity with a Kumo wireless sensor or an MHK2 thermostat.
- Unit keys fetched once from the Kumo cloud with the Mitsubishi Comfort
  account, or typed in; the adapters are reached at the IP addresses given in
  the configuration.
- "Search for indoor units" action, reporting the units that answer, the
  addresses that do not and the keys refused.
- Dashboard widget with every unit at a glance and a "Turn all off" button.
- Scene triggers "Indoor unit changed outside Gladys" and "Filter needs
  cleaning"; scene actions "Start with settings" and "Turn off every indoor
  unit".
- English, French, German and Spanish texts and documentation.

[Unreleased]: https://github.com/guim31/gladys-mitsubishi-comfort/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/guim31/gladys-mitsubishi-comfort/releases/tag/v1.0.0
