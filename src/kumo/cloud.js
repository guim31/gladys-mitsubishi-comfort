// -----------------------------------------------------------------------------
// One-time retrieval of the unit keys from the Kumo cloud (the "v3" API of the
// Mitsubishi Comfort app, which replaced Kumo Cloud), as pykumo 0.5 does
// (`py_kumo_cloud_account_v3.py`):
//
//   1. POST /v3/login                    -> JWT access token
//   2. GET  /v3/sites/, /v3/sites/{id}/zones -> the units (serial, name)
//   3. GET  /v3/devices/{serial}/status  -> `cryptoSerial`
//   4. Socket.IO (Engine.IO 4, HTTP long polling) on the socket host:
//      subscribe, ask `force_adapter_request` -> `adapter_update` events
//      carrying each unit's `password`.
//
// The cloud never gives the adapters' local addresses: the user enters them.
// Everything after this exchange is local. The account password is sent to
// the Kumo cloud only, and never logged nor stored by the integration.
// -----------------------------------------------------------------------------

export const CLOUD_SETTINGS = {
  baseUrl: 'https://app-prod.kumocloud.com',
  socketUrl: 'https://socket-prod.kumocloud.com',
  appVersion: '3.2.4',
  // Short enough for the whole search to fit the 120 s Gladys allows an action.
  requestTimeoutMs: 15_000,
  // How long to wait for the `adapter_update` events (pykumo: 60 s).
  passwordTimeoutMs: 40_000,
  // One long poll of the socket.
  pollTimeoutMs: 25_000,
};

/** Why the retrieval failed: `login` (refused), `network`, or `api` (unexpected answer). */
export class CloudError extends Error {
  constructor(kind, message) {
    super(message);
    this.name = 'CloudError';
    this.kind = kind;
  }
}

const SIO_CONNECT = '40';
const SIO_CONNECT_ERROR = '44';
const SIO_EVENT = '42';
const EIO_PING = '2';
const EIO_PONG = '3';

/** Engine.IO 4 packs several messages in one body, separated by 0x1e. */
export function splitMessages(raw) {
  if (!raw) {
    return [];
  }
  return raw.split('\x1e').map((message) => {
    const match = message.match(/^(\d+):(.*)$/s);
    return match ? match[2] : message;
  });
}

/** `{ serial: password }` from the `adapter_update` events of a socket body. */
export function extractPasswords(raw, wanted) {
  const found = {};
  for (const message of splitMessages(raw)) {
    if (!message.startsWith(SIO_EVENT)) {
      continue;
    }
    let payload;
    try {
      payload = JSON.parse(message.slice(SIO_EVENT.length));
    } catch {
      continue;
    }
    if (
      Array.isArray(payload) &&
      payload[0] === 'adapter_update' &&
      payload[1] &&
      typeof payload[1] === 'object'
    ) {
      const serial = payload[1].deviceSerial;
      const password = payload[1].password;
      if (wanted.has(serial) && typeof password === 'string' && password !== '') {
        found[serial] = password;
      }
    }
  }
  return found;
}

/** The `id` claim of a JWT (the account subscription needs it). */
export function userIdOf(token) {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    return payload?.id === undefined || payload.id === null ? null : String(payload.id);
  } catch {
    return null;
  }
}

export class KumoCloud {
  /**
   * @param {object} options
   * @param {string} options.username
   * @param {string} options.password
   * @param {object} [options.settings] CLOUD_SETTINGS overrides (test seam)
   * @param {typeof fetch} [options.fetch]
   * @param {() => number} [options.now]
   */
  constructor({ username, password, settings, fetch: fetchImpl, now = () => Date.now() }) {
    this.username = username;
    this.password = password;
    this.settings = { ...CLOUD_SETTINGS, ...settings };
    this.fetch = fetchImpl ?? globalThis.fetch;
    this.now = now;
    this.access = null;
    this.refreshToken = null;
    // The socket host may pin a session with cookies (a load balancer): one jar per host.
    this.cookies = new Map();
  }

  baseHeaders() {
    return {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'x-app-version': this.settings.appVersion,
    };
  }

  async call(url, init = {}, timeoutMs = this.settings.requestTimeoutMs) {
    const headers = { ...init.headers };
    const host = new URL(url).host;
    const jar = this.cookies.get(host) ?? new Map();
    this.cookies.set(host, jar);
    if (jar.size > 0) {
      headers.Cookie = [...jar].map(([name, value]) => `${name}=${value}`).join('; ');
    }
    let response;
    try {
      response = await this.fetch(url, {
        ...init,
        headers,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new CloudError('network', `Kumo cloud unreachable: ${err.cause?.code ?? err.message}`);
    }
    for (const cookie of response.headers.getSetCookie?.() ?? []) {
      const [pair] = cookie.split(';');
      const at = pair.indexOf('=');
      if (at > 0) {
        jar.set(pair.slice(0, at).trim(), pair.slice(at + 1).trim());
      }
    }
    return response;
  }

  async login() {
    const response = await this.call(`${this.settings.baseUrl}/v3/login`, {
      method: 'POST',
      headers: this.baseHeaders(),
      body: JSON.stringify({
        username: this.username,
        password: this.password,
        appVersion: this.settings.appVersion,
      }),
    });
    if (!response.ok) {
      // Read the body: the connection is then released at once.
      await response.text().catch(() => '');
    }
    if (response.status === 401 || response.status === 403 || response.status === 400) {
      throw new CloudError('login', `The Kumo cloud refuses the account (HTTP ${response.status})`);
    }
    if (!response.ok) {
      throw new CloudError('api', `Kumo cloud login failed (HTTP ${response.status})`);
    }
    const body = await response.json().catch(() => ({}));
    this.access = body?.token?.access ?? null;
    this.refreshToken = body?.token?.refresh ?? null;
    if (typeof this.access !== 'string' || this.access === '') {
      throw new CloudError('api', 'The Kumo cloud login answer has no token');
    }
  }

  async get(path) {
    const response = await this.call(`${this.settings.baseUrl}${path}`, {
      headers: { ...this.baseHeaders(), Authorization: `Bearer ${this.access}` },
    });
    if (!response.ok) {
      await response.text().catch(() => '');
      throw new CloudError('api', `Kumo cloud ${path.split('/')[2]}: HTTP ${response.status}`);
    }
    return response.json().catch(() => null);
  }

  /**
   * Every unit of the account with its keys:
   * `[{ serial, label, password, cryptoSerial }]` (a key may be missing when
   * the cloud did not give it).
   */
  async fetchCredentials() {
    await this.login();
    const units = new Map();
    const sites = await this.get('/v3/sites/');
    for (const site of Array.isArray(sites) ? sites : []) {
      if (typeof site?.id !== 'string' || site.id === '') {
        continue;
      }
      const zones = await this.get(`/v3/sites/${encodeURIComponent(site.id)}/zones`);
      for (const zone of Array.isArray(zones) ? zones : []) {
        const serial = zone?.adapter?.deviceSerial;
        if (typeof serial === 'string' && serial !== '' && !units.has(serial)) {
          units.set(serial, {
            serial,
            label: typeof zone.name === 'string' ? zone.name : '',
            password: '',
            cryptoSerial: '',
          });
        }
      }
    }
    for (const unit of units.values()) {
      const status = await this.get(`/v3/devices/${encodeURIComponent(unit.serial)}/status`).catch(
        () => null,
      );
      if (typeof status?.cryptoSerial === 'string') {
        unit.cryptoSerial = status.cryptoSerial;
      }
    }
    if (units.size > 0) {
      const passwords = await this.socketPasswords(new Set(units.keys()));
      for (const [serial, password] of Object.entries(passwords)) {
        units.get(serial).password = password;
      }
    }
    return [...units.values()];
  }

  /** The Socket.IO session that makes the cloud send the unit passwords. */
  async socketPasswords(wanted) {
    const { socketUrl, pollTimeoutMs, passwordTimeoutMs } = this.settings;
    const auth = { Authorization: `Bearer ${this.access}`, Accept: '*/*' };
    const handshake = await this.call(`${socketUrl}/socket.io/?EIO=4&transport=polling`, {
      headers: auth,
    });
    const opening = await handshake.text();
    if (!handshake.ok || !opening.startsWith('0')) {
      throw new CloudError('api', `Kumo socket handshake failed (HTTP ${handshake.status})`);
    }
    let sid;
    try {
      sid = JSON.parse(opening.slice(1)).sid;
    } catch {
      sid = null;
    }
    if (typeof sid !== 'string' || sid === '') {
      throw new CloudError('api', 'Kumo socket handshake without session');
    }
    const url = `${socketUrl}/socket.io/?EIO=4&transport=polling&sid=${encodeURIComponent(sid)}`;
    const post = (data) =>
      this.call(url, {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'text/plain;charset=UTF-8' },
        body: data,
      }).then((response) => response.text());
    const poll = (timeoutMs = pollTimeoutMs) =>
      this.call(url, { headers: auth }, timeoutMs).then(async (response) => {
        if (!response.ok) {
          throw new CloudError('api', `Kumo socket poll failed (HTTP ${response.status})`);
        }
        return response.text();
      });

    const passwords = {};
    const take = (raw) => Object.assign(passwords, extractPasswords(raw, wanted));

    await post(SIO_CONNECT);
    const connected = await poll();
    if (connected.startsWith(SIO_CONNECT_ERROR)) {
      throw new CloudError('api', 'The Kumo socket refuses the session');
    }
    take(connected);
    const userId = userIdOf(this.access);
    if (userId) {
      await post(`${SIO_EVENT}${JSON.stringify(['subscribe', '', userId])}`);
    }
    const serials = [...wanted];
    await post(
      serials.map((serial) => `${SIO_EVENT}${JSON.stringify(['subscribe', serial])}`).join('\x1e'),
    );
    await post(
      serials
        .map(
          (serial) =>
            `${SIO_EVENT}${JSON.stringify(['force_adapter_request', serial, 'adapterStatus'])}`,
        )
        .join('\x1e'),
    );
    await post(
      [['device_status_v2', ''], ...serials.map((serial) => ['device_status_v2', serial])]
        .map((event) => `${SIO_EVENT}${JSON.stringify(event)}`)
        .join('\x1e'),
    );

    const deadline = this.now() + passwordTimeoutMs;
    while (this.now() < deadline && serials.some((serial) => !passwords[serial])) {
      let raw;
      try {
        raw = await poll(Math.min(pollTimeoutMs, Math.max(1000, deadline - this.now() + 1000)));
      } catch (err) {
        if (err.kind === 'network' && /timeout|abort/i.test(err.message)) {
          continue;
        }
        break;
      }
      take(raw);
      if (splitMessages(raw).includes(EIO_PING)) {
        await post(EIO_PONG).catch(() => {});
      }
    }
    return passwords;
  }
}
