// -----------------------------------------------------------------------------
// The Kumo hub: matches the adapter addresses with the unit keys, reads the
// units at the configured pace, publishes their devices and states to Gladys,
// runs the commands and fires the scene triggers.
//
// Keys: typed by hand (`IP,password,cryptoSerial`), or fetched once from the
// Kumo cloud with the user's account and kept under /data. The cloud does not
// know the local addresses: each typed address is tried with the candidate
// keys until one is accepted (what pykumo does with the DHCP addresses).
//
// Polling only: an adapter never pushes its changes (remote control, the
// Comfort app). The core cannot be trusted to poll either
// (GladysAssistant/Gladys#3198), so the hub reads the units the user added by
// its own timer, every 30 s by default; the core's onPoll stays a fallback,
// skipped while the timer runs.
// -----------------------------------------------------------------------------

import { createHash } from 'node:crypto';
import { GladysApiError, createLogger } from '@gladysassistant/integration-sdk';
import {
  CommandError,
  FEATURE_KEYS,
  KUMO_MODES,
  MODE_WORDS,
  baseMode,
  buildDevice,
  capabilitiesOf,
  commandFor,
  deviceIds,
  deviceName,
  deviceValues,
  fanCommand,
  featureSpecs,
  gladysMode,
  isOn,
  kumoMode,
  structureOf,
  targetCommand,
  targetOf,
} from './devices.js';
import { CloudError, KumoCloud } from './kumo/cloud.js';
import { STATUS_PATH, humidityOf, probeUnit, readUnit } from './kumo/unit.js';
import { ProblemLog } from './problems.js';
import { ActionFailure, CONNECTION_TEXT, errorText, stillOnText } from './texts.js';

const logger = createLogger({ name: 'kumo-hub' });

export const WIDGET_KEY = 'overview';
export const TRIGGERS = {
  CHANGED: 'changed_outside_gladys',
  FILTER: 'filter_dirty',
};
// What changed, for the `change` filter of the first trigger.
export const CHANGES = {
  TURNED_ON: 'turned_on',
  TURNED_OFF: 'turned_off',
  SETTINGS: 'settings',
};

export const HUB_TIMINGS = {
  // New probe of the addresses without a unit (an adapter back on the network).
  rediscoveryMs: 15 * 60_000,
  // Earliest new probe after a unit stopped answering.
  lostRescanMs: 5 * 60_000,
  // Earliest automatic new request to the Kumo cloud (keys refused, new unit).
  cloudRetryMs: 6 * 60 * 60_000,
  // Polls in a row without answer before a unit is "unreachable".
  unreachableAfter: 2,
  // An unchanged value is published again at least this often (Gladys shows
  // "no recent value" after 48 h).
  heartbeatMs: 6 * 60 * 60_000,
};

const TIMER_MIN_GAP = 0.5;
const ONPOLL_MIN_GAP = 0.9;
const WIDGET_KEYS = [
  FEATURE_KEYS.POWER,
  FEATURE_KEYS.MODE,
  FEATURE_KEYS.TARGET,
  FEATURE_KEYS.INDOOR,
];

const isGladysFailure = (err) =>
  err instanceof GladysApiError ||
  err?.name === 'TimeoutError' ||
  err?.name === 'AbortError' ||
  (err instanceof TypeError && err.message === 'fetch failed');

const describe = (err) => {
  const code = err?.cause?.code;
  return code && !err.message.includes(code) ? `${err.message} (${code})` : err.message;
};

/** A setpoint moved by half a degree or more (adapters may normalize the value written). */
const moved = (a, b) =>
  typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) >= 0.5 : a !== b;

const isGiven = (value) => value !== undefined && value !== null && String(value).trim() !== '';

/** A stable id for a unit whose adapter gives no serial: from its crypto serial. */
const fallbackSerial = (cryptoSerial) =>
  `key-${createHash('sha256').update(String(cryptoSerial).toLowerCase()).digest('hex').slice(0, 12)}`;

const DUMMY_KEY = Object.freeze({ password: 'AAAA', cryptoSerial: '00'.repeat(12) });

const keyOf = (entry) => `${entry.password}|${String(entry.cryptoSerial).toLowerCase()}`;

/** The user-facing error of a failed exchange with a unit. */
function failure(err) {
  if (err instanceof ActionFailure) {
    return err;
  }
  if (err instanceof CommandError) {
    return new ActionFailure(errorText(err.key));
  }
  const kind = err?.kind;
  if (kind === 'unreachable' || kind === 'auth' || kind === 'busy') {
    return new ActionFailure(errorText(kind));
  }
  if (!kind) {
    // Not an exchange with the unit: a bug, worth a trace in the logs.
    logger.error('Unexpected error during a command', err);
  }
  // Anything else (an adapter error, an unexpected answer): still in red, in
  // every language.
  return new ActionFailure(errorText('refused'));
}

export class KumoHub {
  /**
   * @param {object} options
   * @param {object} options.gladys GladysIntegration (or the SDK's fake)
   * @param {object} options.store persistence (src/store.js)
   * @param {object} options.client KumoClient
   * @param {(account: object) => object} [options.createCloud] KumoCloud factory
   * @param {boolean} [options.timers] periodic timers (off in tests)
   * @param {object} [options.timings] HUB_TIMINGS overrides
   * @param {() => number} [options.now]
   */
  constructor({
    gladys,
    store,
    client,
    createCloud,
    timers = true,
    timings,
    now = () => Date.now(),
  }) {
    this.gladys = gladys;
    this.store = store;
    this.client = client;
    this.createCloud = createCloud ?? ((account) => new KumoCloud(account));
    this.timersEnabled = timers;
    this.timings = { ...HUB_TIMINGS, ...timings };
    this.now = now;
    this.config = null;
    /** @type {Map<string, object>} units, by adapter serial */
    this.records = new Map();
    /** @type {Map<string, object>} keys fetched from the cloud, by serial */
    this.cloudKeys = new Map();
    /** @type {Map<string, string>} last probe result by address: ok, unreachable, nokey */
    this.hostResults = new Map();
    this.cloud = null;
    this.lastCloudAt = null;
    this.pending = new Set();
    this.pollTimer = null;
    this.rediscoveryTimer = null;
    this.polling = null;
    this.discovering = null;
    this.queuedDiscovery = null;
    // Addresses probed and units found by the last discovery round.
    this.probedThisRound = new Set();
    this.adoptedThisRound = new Set();
    this.lastLostRescan = 0;
    this.stopped = false;
    this.problems = new ProblemLog(logger);
  }

  // --- Lifecycle -------------------------------------------------------------

  async start(config) {
    this.config = config;
    await this.restore();
    // First: polling must not depend on the publications below succeeding.
    this.startTimers();
    await this.discover();
    await this.publishDevices();
    await this.publishAllStates();
    await this.publishTransports();
    await this.publishConnectionStatus();
    this.requestWidgetRefresh();
  }

  /** Gladys came back (restart, network): it may have lost what was published. */
  async resync(config) {
    this.config = config;
    if (!this.pollTimer) {
      this.startTimers();
    }
    this.gladys.forgetPublishedStates();
    for (const record of this.records.values()) {
      record.published = {};
    }
    await this.publishDevices();
    await this.publishAllStates();
    await this.publishTransports();
    await this.publishConnectionStatus();
    this.gladysRecovered();
    this.requestWidgetRefresh();
  }

  async reconfigure(config) {
    const previous = this.config;
    this.config = config;
    const accountChanged =
      JSON.stringify(previous?.account ?? null) !== JSON.stringify(config.account ?? null);
    if (
      !previous ||
      accountChanged ||
      previous.hosts.join(',') !== config.hosts.join(',') ||
      JSON.stringify(previous.manualKeys) !== JSON.stringify(config.manualKeys)
    ) {
      await this.discover({ forceCloud: accountChanged && config.account !== null });
    }
    if (previous && previous.pollSeconds !== config.pollSeconds) {
      this.startTimers();
    }
    await this.publishDevices();
    await this.publishAllStates();
    await this.publishTransports();
    await this.publishConnectionStatus();
    this.requestWidgetRefresh();
  }

  startTimers() {
    if (!this.timersEnabled || this.stopped) {
      return;
    }
    clearInterval(this.pollTimer);
    clearInterval(this.rediscoveryTimer);
    this.pollTimer = setInterval(() => this.track(this.pollAll()), this.config.pollSeconds * 1000);
    this.rediscoveryTimer = setInterval(
      () => this.track(this.rediscover({ onlyMissing: true })),
      this.timings.rediscoveryMs,
    );
  }

  async stop() {
    this.stopped = true;
    clearInterval(this.pollTimer);
    clearInterval(this.rediscoveryTimer);
    await this.idle();
    await this.store.flush();
  }

  track(promise) {
    const tracked = Promise.resolve(promise)
      .catch((err) => this.backgroundFailed(err))
      .finally(() => this.pending.delete(tracked));
    this.pending.add(tracked);
    return tracked;
  }

  backgroundFailed(err) {
    if (isGladysFailure(err)) {
      this.problems.fail('gladys', `Gladys does not take the Kumo updates: ${describe(err)}`);
    } else {
      this.problems.fail(`bug:${err?.message}`, 'Background task failed', 'error', err);
    }
  }

  gladysRecovered() {
    this.problems.recover('gladys', 'Gladys takes the Kumo updates again');
  }

  async idle() {
    while (this.pending.size > 0) {
      await Promise.all([...this.pending]);
    }
  }

  // --- Persistence -----------------------------------------------------------

  async restore() {
    const data = await this.store.load();
    for (const [serial, saved] of Object.entries(data.units ?? {})) {
      if (
        !saved ||
        typeof saved.host !== 'string' ||
        typeof saved.password !== 'string' ||
        typeof saved.cryptoSerial !== 'string'
      ) {
        continue;
      }
      const record = this.createRecord({ serial, ...saved });
      record.caps = capabilitiesOf({}, saved.caps ?? {});
      if (saved.caps?.setpoints) {
        Object.assign(record.caps, saved.caps);
      }
      record.lastMode = typeof saved.lastMode === 'string' ? saved.lastMode : null;
      this.records.set(serial, record);
    }
    for (const [serial, saved] of Object.entries(data.cloudKeys ?? {})) {
      if (saved && typeof saved.password === 'string' && typeof saved.cryptoSerial === 'string') {
        this.cloudKeys.set(serial, { serial, ...saved });
      }
    }
    this.lastCloudAt = typeof data.lastCloudAt === 'number' ? data.lastCloudAt : null;
  }

  save() {
    const units = {};
    for (const record of this.records.values()) {
      units[record.serial] = {
        host: record.host,
        name: record.name,
        password: record.password,
        cryptoSerial: record.cryptoSerial,
        firmware: record.firmware,
        caps: record.caps,
        lastMode: record.lastMode,
      };
    }
    const cloudKeys = {};
    for (const [serial, entry] of this.cloudKeys) {
      cloudKeys[serial] = {
        label: entry.label,
        password: entry.password,
        cryptoSerial: entry.cryptoSerial,
      };
    }
    return this.store.save({ units, cloudKeys, lastCloudAt: this.lastCloudAt });
  }

  // --- Discovery -------------------------------------------------------------

  createRecord({ serial, host, name = '', password, cryptoSerial, firmware = null }) {
    return {
      serial,
      host,
      name,
      password,
      cryptoSerial,
      firmware,
      caps: capabilitiesOf({}),
      status: null,
      humidity: null,
      lastMode: null,
      reachable: null,
      failures: 0,
      commandSeq: 0,
      lastReadAt: null,
      lastCoreReadAt: null,
      published: {},
    };
  }

  /**
   * Probe the addresses (all of them, or only those without a unit) with the
   * candidate keys. Resolves with the number of units answering.
   */
  discover(options = {}) {
    // One run at a time. A call during a run queues one more run after it
    // (what the running one probed may already be stale); calls made while
    // that one waits join it, the strongest options winning.
    if (this.queuedDiscovery) {
      const queued = this.queuedDiscovery;
      queued.options.forceCloud ||= options.forceCloud === true;
      queued.options.onlyMissing &&= options.onlyMissing === true;
      return queued.promise;
    }
    const options_ = {
      forceCloud: options.forceCloud === true,
      onlyMissing: options.onlyMissing === true,
    };
    const previous = this.discovering;
    if (!previous) {
      const run = this.runDiscovery(options_).finally(() => {
        if (this.discovering === run) {
          this.discovering = null;
        }
      });
      this.discovering = run;
      return run;
    }
    const queued = { options: options_ };
    queued.promise = previous
      .catch(() => {})
      .then(() => {
        this.queuedDiscovery = null;
        return this.runDiscovery(queued.options);
      })
      .finally(() => {
        if (this.discovering === queued.promise) {
          this.discovering = null;
        }
      });
    this.queuedDiscovery = queued;
    this.discovering = queued.promise;
    return queued.promise;
  }

  async runDiscovery({ forceCloud = false, onlyMissing = false } = {}) {
    // The search report tells about this round's cloud request only.
    this.cloud = null;
    let askedCloud = false;
    if (
      this.config.account &&
      (forceCloud || this.cloudKeys.size === 0) &&
      this.cloudAllowed(forceCloud)
    ) {
      await this.fetchCloudKeys();
      askedCloud = true;
    }
    const known = [...this.records.values()].map((record) => record.host);
    let hosts = [...new Set([...this.config.hosts, ...known])];
    if (onlyMissing) {
      const answering = new Set(
        [...this.records.values()].filter((r) => r.reachable === true).map((r) => r.host),
      );
      hosts = hosts.filter((host) => !answering.has(host));
    }
    this.probedThisRound = new Set(hosts);
    this.adoptedThisRound = new Set();
    let results = await Promise.all(hosts.map((host) => this.probeHost(host)));
    const keyless = hosts.filter((_, index) => results[index] === 'nokey');
    if (keyless.length > 0 && this.config.account && !askedCloud && this.cloudAllowed(false)) {
      // A unit the cloud keys do not open: new, or its keys changed.
      await this.fetchCloudKeys();
      const retried = await Promise.all(keyless.map((host) => this.probeHost(host)));
      results = results.map((result, index) => {
        const at = keyless.indexOf(hosts[index]);
        return at === -1 ? result : retried[at];
      });
    }
    for (const record of this.records.values()) {
      const result = hosts.includes(record.host)
        ? (this.hostResults.get(record.host) ?? null)
        : null;
      // Its address probed, but this unit not found there: silent, refusing
      // its keys, or answered by another unit (DHCP gave it the address).
      const missing = result !== null && !this.adoptedThisRound.has(record.serial);
      if (record.reachable === null && (result === null || missing)) {
        // Known from /data, silent since the start: unreachable, no event.
        record.reachable = false;
      } else if (record.reachable === true && missing) {
        // Another unit at its address is certain; silence or a refused key
        // may be passing (busy adapter): lost after as many as a poll needs.
        record.failures += 1;
        if (result !== 'ok' && record.failures < this.timings.unreachableAfter) {
          continue;
        }
        record.reachable = false;
        logger.info(`${this.label(record)} no longer answers at ${record.host}`);
        await this.publishTransports([record]);
        this.requestWidgetRefresh();
      }
    }
    await this.save();
    return [...this.records.values()].filter((record) => record.reachable === true).length;
  }

  cloudAllowed(force) {
    return (
      force ||
      this.lastCloudAt === null ||
      this.now() - this.lastCloudAt >= this.timings.cloudRetryMs
    );
  }

  /** Ask the Kumo cloud for the keys of the account's units. */
  async fetchCloudKeys() {
    this.lastCloudAt = this.now();
    try {
      const cloud = this.createCloud(this.config.account);
      const units = await cloud.fetchCredentials();
      let keys = 0;
      for (const unit of units) {
        if (unit.password && unit.cryptoSerial) {
          this.cloudKeys.set(unit.serial, unit);
          keys += 1;
        }
      }
      this.cloud = { status: 'ok', units: units.length, keys };
      logger.info(`Kumo cloud: ${units.length} unit(s), keys of ${keys} retrieved`);
      this.problems.recover('cloud', null);
    } catch (err) {
      const status = err instanceof CloudError && err.kind === 'login' ? 'login' : 'failed';
      this.cloud = { status, units: 0, keys: 0 };
      this.problems.fail('cloud', `Kumo cloud: the keys could not be retrieved (${err.message})`);
    }
    await this.save();
  }

  /** The keys worth trying on an address, the likeliest first. */
  candidates(host) {
    const list = [];
    const seen = new Set();
    const add = (entry) => {
      if (entry && !seen.has(keyOf(entry))) {
        seen.add(keyOf(entry));
        list.push(entry);
      }
    };
    this.config.manualKeys.filter((key) => key.host === host).forEach((key) => add(key));
    const records = [...this.records.values()];
    records.filter((record) => record.host === host).forEach((record) => add(record));
    // Keys of units not answering elsewhere (a unit may have moved).
    const elsewhere = (serial) =>
      records.some(
        (record) => record.serial === serial && record.reachable === true && record.host !== host,
      );
    [...this.cloudKeys.values()]
      .filter((entry) => !elsewhere(entry.serial))
      .forEach((entry) => add(entry));
    records
      .filter((record) => record.host !== host && record.reachable !== true)
      .forEach((record) => add(record));
    return list;
  }

  /**
   * Try the candidate keys on one address: `ok`, `nokey` (every key refused)
   * or `unreachable` (no answer, or no usable answer: busy, malformed).
   */
  async probeHost(host) {
    let result = 'nokey';
    const candidates = this.candidates(host);
    if (candidates.length === 0) {
      // No key to try: a request with a dummy one still tells an adapter
      // that refuses it (no key) from an address that does not answer.
      candidates.push(DUMMY_KEY);
    }
    for (const candidate of candidates) {
      if (candidate === DUMMY_KEY) {
        try {
          await probeUnit(this.client, host, candidate);
        } catch (err) {
          result = err.kind === 'unreachable' ? 'unreachable' : 'nokey';
        }
        break;
      }
      try {
        const probe = await probeUnit(this.client, host, candidate);
        await this.adopt(host, candidate, probe);
        result = 'ok';
        break;
      } catch (err) {
        if (err.kind === 'auth') {
          continue;
        }
        logger.debug(`No Kumo answer from ${host}: ${err.message}`);
        result = 'unreachable';
        break;
      }
    }
    this.hostResults.set(host, result);
    return result;
  }

  /** A unit answered a probe: add it, or update a known one (address, keys). */
  async adopt(host, candidate, probe) {
    // The id must never change for a known unit: a record already opened by
    // this key wins, then the adapter serial, then the cloud serial.
    const serialNumber = probe.info?.serialNumber;
    const known = [...this.records.values()].find((record) => keyOf(record) === keyOf(candidate));
    let serial =
      known?.serial ||
      (typeof serialNumber === 'string' && serialNumber.trim()) ||
      candidate.serial ||
      null;
    if (!serial) {
      if (probe.info === null) {
        // Identity unreadable this time (adapter busy): try again later
        // rather than create an id that would change once it reads.
        const error = new Error('The adapter identity could not be read');
        error.kind = 'busy';
        throw error;
      }
      serial = fallbackSerial(candidate.cryptoSerial);
    }
    this.adoptedThisRound.add(serial);
    let record = this.records.get(serial);
    if (!record) {
      record = this.createRecord({
        serial,
        host,
        password: candidate.password,
        cryptoSerial: candidate.cryptoSerial,
      });
      this.records.set(serial, record);
      logger.info(`Mitsubishi indoor unit ${serial} found at ${host}`);
    } else if (record.host !== host) {
      logger.info(`${this.label(record)} moved from ${record.host} to ${host}`);
    }
    const adapterName = typeof probe.adapter?.name === 'string' ? probe.adapter.name.trim() : '';
    const cloudLabel = this.cloudKeys.get(serial)?.label ?? candidate.label ?? '';
    const before = structureOf(record.caps);
    Object.assign(record, {
      host,
      password: candidate.password,
      cryptoSerial: candidate.cryptoSerial,
      name: adapterName || cloudLabel || record.name,
      firmware:
        typeof probe.info?.firmwareVersion === 'string'
          ? probe.info.firmwareVersion
          : record.firmware,
      caps: capabilitiesOf(probe, record.caps),
    });
    if (record.status !== null && before !== structureOf(record.caps)) {
      logger.info(`${this.label(record)} has new features, update it in the Discovery tab`);
    }
    await this.applyReading(record, {
      status: probe.status,
      humidity: humidityOf(probe.sensors, probe.mhk2),
    });
  }

  async rediscover(options = {}) {
    await this.discover(options);
    await this.publishDevices();
    await this.publishTransports();
    await this.publishConnectionStatus();
    this.gladysRecovered();
  }

  // --- Devices ---------------------------------------------------------------

  async publishDevices() {
    // By address: a stable order for the Discovery tab, whatever answered first.
    const devices = [...this.records.values()]
      .sort((a, b) => a.host.localeCompare(b.host, 'en', { numeric: true }))
      .map((record) => buildDevice(this.gladys, record, this.config.language));
    await this.gladys.publishDiscoveredDevices(devices);
  }

  resolveDevice(externalId) {
    if (typeof externalId !== 'string') {
      return null;
    }
    const prefix = deviceIds(this.gladys, '').device;
    if (!externalId.startsWith(prefix)) {
      return null;
    }
    return this.records.get(externalId.slice(prefix.length)) ?? null;
  }

  createdDevice(record) {
    const id = deviceIds(this.gladys, record.serial).device;
    return (this.gladys.devices ?? []).find((device) => device.external_id === id) ?? null;
  }

  isCreated(record) {
    return this.createdDevice(record) !== null;
  }

  createdRecords() {
    return [...this.records.values()].filter((record) => this.isCreated(record));
  }

  require(externalId) {
    const record = this.resolveDevice(externalId);
    if (!record) {
      throw new ActionFailure(errorText('unknown'));
    }
    return record;
  }

  // --- States ----------------------------------------------------------------

  async publishStates(record) {
    if (!record.status || !this.isCreated(record)) {
      return [];
    }
    const ids = deviceIds(this.gladys, record.serial);
    const values = deviceValues(record);
    const states = [];
    const changed = [];
    for (const spec of featureSpecs(record.caps, this.config.language)) {
      const value = values[spec.key];
      if (value === undefined) {
        continue;
      }
      states.push({ device_feature_external_id: ids.feature(spec.key), state: value });
      if (record.published[spec.key] !== value) {
        changed.push(spec.key);
      }
    }
    await this.gladys.publishChangedStates(states, { heartbeat: this.timings.heartbeatMs });
    for (const key of changed) {
      record.published[key] = values[key];
    }
    return changed;
  }

  async publishAllStates() {
    for (const record of this.records.values()) {
      try {
        await this.publishStates(record);
      } catch (err) {
        this.backgroundFailed(err);
      }
    }
  }

  /** The user added a device: send its states and badge again, nudge the widget. */
  async onDeviceCreated(device) {
    const record = this.resolveDevice(device?.external_id);
    if (!record) {
      return;
    }
    record.published = {};
    this.gladys.forgetPublishedStates(device.external_id);
    await this.publishStates(record);
    await this.publishTransports([record]);
    this.requestWidgetRefresh();
  }

  async publishTransports(records = [...this.records.values()]) {
    const entries = records
      .filter((record) => this.isCreated(record))
      .map((record) => ({
        external_id: deviceIds(this.gladys, record.serial).device,
        transport: record.reachable === true ? 'local' : 'unreachable',
      }));
    for (let at = 0; at < entries.length; at += 100) {
      await this.gladys.publishTransports(entries.slice(at, at + 100));
    }
  }

  async publishConnectionStatus() {
    const records = [...this.records.values()];
    if (this.config.hosts.length === 0 && records.length === 0) {
      await this.gladys.setConnectionStatus(false, CONNECTION_TEXT.noHost);
    } else if (records.length === 0) {
      const keyless = [...this.hostResults.values()].includes('nokey');
      await this.gladys.setConnectionStatus(
        false,
        keyless ? CONNECTION_TEXT.noKey : CONNECTION_TEXT.noAnswer,
      );
    } else if (!records.some((record) => record.reachable === true)) {
      await this.gladys.setConnectionStatus(false, CONNECTION_TEXT.noAnswer);
    } else {
      await this.gladys.setConnectionStatus(true);
    }
  }

  requestWidgetRefresh() {
    this.gladys.requestWidgetRefresh(WIDGET_KEY);
  }

  // --- Polling -----------------------------------------------------------------

  pollAll() {
    this.polling ??= Promise.all(
      this.createdRecords().map((record) =>
        this.refresh(record, { since: record.lastCoreReadAt, minGap: TIMER_MIN_GAP }).then(
          () => null,
          (err) => err,
        ),
      ),
    )
      .then((errors) => {
        const failures = errors.filter(Boolean);
        failures.forEach((err) => this.backgroundFailed(err));
        if (failures.length === 0) {
          this.gladysRecovered();
        }
      })
      .finally(() => {
        this.polling = null;
      });
    return this.polling;
  }

  async onPoll(device) {
    const record = this.resolveDevice(device?.external_id);
    if (!record) {
      return;
    }
    const read = await this.refresh(record, { since: record.lastReadAt, minGap: ONPOLL_MIN_GAP });
    if (read) {
      record.lastCoreReadAt = record.lastReadAt;
    }
  }

  /** Read one unit and publish what changed; false when skipped (read just before). */
  async refresh(record, { since = null, minGap = 0 } = {}) {
    const periodMs = this.config.pollSeconds * 1000;
    if (typeof since === 'number' && this.now() - since < periodMs * minGap) {
      return false;
    }
    record.lastReadAt = this.now();
    const seq = record.commandSeq;
    let reading;
    try {
      reading = await readUnit(this.client, record.host, record, record.caps);
    } catch (err) {
      if (err.kind !== 'unreachable') {
        this.problems.fail(
          `read:${record.serial}`,
          `Cannot read ${this.label(record)}: ${err.message}`,
        );
      }
      // A key refused (unit reset, or addresses swapped by DHCP) or an adapter
      // stuck counts like silence: shown unreachable, then searched again.
      await this.failed(record);
      return true;
    }
    this.problems.recover(`read:${record.serial}`, `${this.label(record)} reads again`);
    if (seq !== record.commandSeq) {
      // A Gladys command ran meanwhile: this reading may predate it.
      return true;
    }
    await this.applyReading(record, reading);
    return true;
  }

  /**
   * A fresh reading (or what a command applied): publish what changed, follow
   * reachability and the remembered mode, fire the triggers when the unit was
   * changed outside Gladys.
   */
  async applyReading(record, { status, humidity }, { own = false } = {}) {
    const before = record.status;
    record.status = { ...(record.status ?? {}), ...status };
    if (humidity !== undefined && humidity !== null) {
      record.humidity = humidity;
    }
    record.failures = 0;
    if (record.reachable !== true) {
      record.reachable = true;
      logger.info(`${this.label(record)} answers at ${record.host}`);
      await this.publishTransports([record]);
      await this.publishConnectionStatus();
      this.requestWidgetRefresh();
    }
    const mode = baseMode(record.status.mode);
    if (mode && mode !== KUMO_MODES.OFF && record.lastMode !== mode) {
      record.lastMode = mode;
      await this.save();
    }
    if (!own && before) {
      this.detectOutsideChange(record, before, record.status);
    }
    if (before && before.filterDirty === false && record.status.filterDirty === true) {
      this.fire(record, TRIGGERS.FILTER, {});
    }
    const changed = await this.publishStates(record);
    if (changed.some((key) => WIDGET_KEYS.includes(key))) {
      this.requestWidgetRefresh();
    }
  }

  detectOutsideChange(record, before, after) {
    const wasOn = isOn(before);
    const nowOn = isOn(after);
    let change = null;
    if (wasOn !== null && nowOn !== null && wasOn !== nowOn) {
      change = nowOn ? CHANGES.TURNED_ON : CHANGES.TURNED_OFF;
    } else if (
      nowOn === true &&
      (baseMode(before.mode) !== baseMode(after.mode) ||
        moved(before.spHeat, after.spHeat) ||
        moved(before.spCool, after.spCool))
    ) {
      change = CHANGES.SETTINGS;
    }
    if (change === null) {
      return;
    }
    const mode = gladysMode(after.mode);
    this.fire(record, TRIGGERS.CHANGED, {
      change,
      power: nowOn ? 'on' : 'off',
      mode: mode === null ? null : MODE_WORDS[mode],
      target_temperature: nowOn ? targetOf(record) : null,
      indoor_temperature: typeof after.roomTemp === 'number' ? after.roomTemp : null,
    });
  }

  fire(record, key, data) {
    if (!this.isCreated(record)) {
      return;
    }
    this.track(
      this.gladys.publishSceneEvent(key, {
        device: deviceIds(this.gladys, record.serial).device,
        ...data,
      }),
    );
  }

  async failed(record) {
    if (this.stopped) {
      return;
    }
    record.failures += 1;
    if (record.failures < this.timings.unreachableAfter) {
      return;
    }
    if (record.reachable !== false) {
      record.reachable = false;
      logger.info(`${this.label(record)} no longer answers at ${record.host}`);
      await this.publishTransports([record]);
      await this.publishConnectionStatus();
      this.requestWidgetRefresh();
    }
    if (this.now() - this.lastLostRescan >= this.timings.lostRescanMs) {
      this.lastLostRescan = this.now();
      this.track(this.rediscover({ onlyMissing: true }));
    }
  }

  label(record) {
    const device = this.createdDevice(record);
    return device?.name ?? deviceName(record);
  }

  // --- Commands ----------------------------------------------------------------

  /** Write status fields, then publish what the unit applied without waiting. */
  async send(record, values, remember) {
    record.commandSeq += 1;
    const write = Object.keys(values).length > 0;
    if (write) {
      try {
        await this.client.write(record.host, record, STATUS_PATH, values);
      } catch (err) {
        if (err.kind === 'unreachable') {
          await this.failed(record);
        }
        throw failure(err);
      }
    }
    if (remember && record.lastMode !== remember) {
      record.lastMode = remember;
      await this.save();
    }
    // The unit has the command: publishing it is Gladys' business, a refusal
    // there must not show the command as failed.
    try {
      if (write) {
        await this.applyReading(record, { status: values }, { own: true });
      } else {
        // Nothing exchanged with the unit (a mode remembered while off): its
        // reachability is not known any better.
        await this.publishStates(record);
      }
    } catch (err) {
      this.backgroundFailed(err);
    }
  }

  /** Read the unit status before a command that depends on it (on or off). */
  async freshStatus(record) {
    let reading;
    try {
      // The status only: the humidity has no say in a command.
      reading = await readUnit(this.client, record.host, record, {
        ...record.caps,
        humiditySource: null,
      });
    } catch (err) {
      if (err.kind === 'unreachable') {
        await this.failed(record);
      }
      throw failure(err);
    }
    try {
      await this.applyReading(record, reading);
    } catch (err) {
      this.backgroundFailed(err);
    }
  }

  /** A Gladys command on a feature of one of the devices. */
  async setValue(device, feature, value) {
    const record = this.require(device?.external_id);
    const prefix = `${device.external_id}:`;
    const key = feature?.external_id?.startsWith(prefix)
      ? feature.external_id.slice(prefix.length)
      : null;
    if (
      key === FEATURE_KEYS.MODE ||
      key === FEATURE_KEYS.TARGET ||
      (key === FEATURE_KEYS.POWER && Number(value) > 0)
    ) {
      // These depend on the current mode (a mode applied or only remembered,
      // the setpoint of that mode, the mode "on" resumes): not on a cache
      // that may predate a remote control.
      await this.freshStatus(record);
    }
    let command;
    try {
      command = commandFor(record, key, value);
    } catch (err) {
      throw failure(err);
    }
    logger.info(`${this.label(record)}: ${key} set to ${value}`);
    await this.send(record, command.values, command.remember);
  }

  /**
   * Turn a unit on with a mode, and optionally a setpoint and a fan speed, in
   * one request (the scene action).
   */
  async applySettings(deviceExternalId, { mode, target, fan }) {
    const record = this.require(deviceExternalId);
    let values;
    try {
      const kumo = kumoMode(record.caps, mode);
      values = { mode: kumo };
      if (isGiven(target)) {
        const celsius = Number(String(target).replace(',', '.'));
        Object.assign(values, targetCommand(record, kumo, celsius));
      }
      if (isGiven(fan)) {
        Object.assign(values, fanCommand(record.caps, fan));
      }
    } catch (err) {
      throw failure(err);
    }
    logger.info(`${this.label(record)}: settings applied (mode ${MODE_WORDS[mode]})`);
    await this.send(record, values, values.mode);
    return record;
  }

  /** Turn a unit on or off (the widget). */
  async switchPower(deviceExternalId, on) {
    const record = this.require(deviceExternalId);
    if (on) {
      // Already on by the remote: keep its mode rather than the remembered one.
      await this.freshStatus(record);
    }
    const { values } = commandFor(record, FEATURE_KEYS.POWER, on ? 1 : 0);
    logger.info(`${this.label(record)}: turned ${on ? 'on' : 'off'}`);
    await this.send(record, values);
  }

  /**
   * Turn off every unit the user added. Resolves with how many were on (or
   * unknown) before; fails when there is none in Gladys, or when one of them
   * could not be turned off.
   */
  async turnOffAll() {
    const created = this.createdRecords();
    if (created.length === 0) {
      throw new ActionFailure(errorText('noDevice'));
    }
    // Every answering unit, whatever the cache says (a remote may have turned
    // one on since the last reading): "off" is harmless to a unit already
    // off. A unit known unreachable (unplugged for the season) is left out:
    // it would turn every run of the action red, after the timeouts.
    const targets = created.filter((record) => record.reachable !== false);
    const wasOn = targets.filter((record) => isOn(record.status) !== false);
    logger.info(`Turning off ${targets.length} Mitsubishi indoor unit(s)`);
    const results = await Promise.allSettled(
      targets.map((record) => this.send(record, { mode: KUMO_MODES.OFF })),
    );
    const rejected = results.find((result) => result.status === 'rejected');
    if (rejected) {
      // Say which ones may still run, after the reason.
      const names = targets
        .filter((_, index) => results[index].status === 'rejected')
        .map((record) => this.label(record))
        .join(', ');
      const reason = failure(rejected.reason).message;
      const left = stillOnText(names);
      throw new ActionFailure(
        Object.fromEntries(
          Object.keys(left).map((language) => [language, `${reason[language]} ${left[language]}`]),
        ),
      );
    }
    return wasOn.length;
  }

  /** What the Configuration screen's "Search" action reports. */
  summary() {
    const hosts = [
      ...new Set([...this.config.hosts, ...[...this.records.values()].map((r) => r.host)]),
    ];
    const unitHosts = new Set([...this.records.values()].map((record) => record.host));
    return {
      hostCount: hosts.length,
      devices: [...this.records.values()].map((record) => ({
        name: this.label(record),
        host: record.host,
        // What this search saw: the badge waits for a second silence, the
        // report does not.
        reachable:
          record.reachable === true &&
          (!this.probedThisRound.has(record.host) || this.adoptedThisRound.has(record.serial)),
      })),
      silentHosts: hosts.filter(
        (host) => !unitHosts.has(host) && this.hostResults.get(host) === 'unreachable',
      ),
      keylessHosts: hosts.filter(
        (host) => !unitHosts.has(host) && this.hostResults.get(host) === 'nokey',
      ),
      cloud: this.cloud,
      invalidHosts: this.config.invalidHosts,
      invalidKeys: this.config.invalidKeys,
    };
  }
}
