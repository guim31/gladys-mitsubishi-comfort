// -----------------------------------------------------------------------------
// Integration configuration: defaults (they mirror the `default` values of the
// manifest `config_schema`, see test/manifest.test.js) and normalization, so
// the rest of the code never deals with strings, blanks or `undefined`.
// -----------------------------------------------------------------------------

export const LANGUAGES = ['en', 'fr', 'de', 'es'];

// Seconds between two reads of every unit (`poll_interval` options).
export const POLL_INTERVALS = [15, 30, 60];

export const DEFAULT_CONFIG = {
  hosts: '',
  kumo_username: '',
  poll_interval: '30',
  language: 'fr',
};

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const MAX_HOSTS = 64;

/** A dotted IPv4 address without leading zeros, or null. */
export function normalizeIp(raw) {
  const match = typeof raw === 'string' ? raw.trim().match(IPV4) : null;
  if (!match || !match.slice(1).every((part) => Number(part) <= 255)) {
    return null;
  }
  return match.slice(1).map(Number).join('.');
}

/**
 * Parse the adapter address list (commas, semicolons, spaces or new lines).
 * @param {unknown} raw
 * @returns {{ hosts: string[], invalid: string[] }}
 */
export function parseHosts(raw) {
  const hosts = [];
  const invalid = [];
  const entries = typeof raw === 'string' ? raw.split(/[\s,;]+/) : [];
  for (const entry of entries) {
    if (!entry.trim()) {
      continue;
    }
    const host = normalizeIp(entry);
    if (!host) {
      invalid.push(entry.trim().slice(0, 40));
    } else if (!hosts.includes(host) && hosts.length < MAX_HOSTS) {
      hosts.push(host);
    }
  }
  return { hosts, invalid };
}

/**
 * Parse the keys typed by hand: one entry per unit, `IP,password,cryptoSerial`
 * (the base64 password and hex crypto serial of pykumo's `kumo_cfg.json`),
 * entries separated by semicolons, spaces or new lines.
 * @returns {{ keys: Array<{ host: string, password: string, cryptoSerial: string }>, invalid: number }}
 *   `invalid` counts the entries ignored (never echoed: they hold secrets)
 */
export function parseManualKeys(raw) {
  const keys = [];
  let invalid = 0;
  const entries = typeof raw === 'string' ? raw.split(/[\s;]+/) : [];
  for (const entry of entries) {
    if (!entry.trim()) {
      continue;
    }
    const [ip, password, cryptoSerial, ...rest] = entry.split(',').map((part) => part.trim());
    const host = normalizeIp(ip ?? '');
    if (
      !host ||
      rest.length > 0 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(password ?? '') ||
      !/^[0-9a-fA-F]{18,}$/.test(cryptoSerial ?? '')
    ) {
      invalid += 1;
      continue;
    }
    if (!keys.some((key) => key.host === host) && keys.length < MAX_HOSTS) {
      keys.push({ host, password, cryptoSerial: cryptoSerial.toLowerCase() });
    }
  }
  return { keys, invalid };
}

const text = (value) => (typeof value === 'string' ? value.trim() : '');

/**
 * @param {Record<string, unknown>} raw the configuration returned by the SDK
 */
export function normalizeConfig(raw = {}) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const { hosts, invalid } = parseHosts(
    typeof source.hosts === 'string' ? source.hosts : DEFAULT_CONFIG.hosts,
  );
  const manual = parseManualKeys(source.manual_keys);
  for (const key of manual.keys) {
    if (!hosts.includes(key.host)) {
      hosts.push(key.host);
    }
  }
  const interval = Number(source.poll_interval ?? DEFAULT_CONFIG.poll_interval);
  const username = text(source.kumo_username);
  const password = typeof source.kumo_password === 'string' ? source.kumo_password : '';
  return {
    hosts,
    invalidHosts: invalid,
    manualKeys: manual.keys,
    invalidKeys: manual.invalid,
    account: username && password ? { username, password } : null,
    pollSeconds: POLL_INTERVALS.includes(interval)
      ? interval
      : Number(DEFAULT_CONFIG.poll_interval),
    language: LANGUAGES.includes(source.language) ? source.language : DEFAULT_CONFIG.language,
  };
}
