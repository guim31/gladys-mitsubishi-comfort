// -----------------------------------------------------------------------------
// Local HTTP client of the Kumo Wi-Fi adapters.
//
// The protocol (dlarrick/pykumo): `PUT http://<adapter>/api?m=<token>` with a
// JSON body `{"c": {...}}`. An empty object reads that branch, a value writes
// it; the adapter answers `{"r": {...}}` with the same shape, or
// `{"_api_error": "..."}`.
//
// The adapters are small: few sockets, little memory. Like pykumo, every
// request to one adapter waits for the previous one (one connection at a
// time), with a short idle gap between two, and closes its connection
// (`Connection: close`). A transport error is retried once; the adapter's
// transient errors (`serializer_error`, `__no_memory`, and the occasional
// `device_authentication_error`) a few times, a second apart.
// -----------------------------------------------------------------------------

import { request as httpRequest } from 'node:http';
import { decodeCredentials, signRequest } from './token.js';

export const CLIENT_TIMINGS = {
  // Whole request, connection included (pykumo: 1.2 s to connect, 8 s to answer).
  timeoutMs: 8000,
  // Idle time left to an adapter between two requests (pykumo: 0.25 s).
  minGapMs: 250,
  // Wait before retrying an adapter error.
  retryDelayMs: 1000,
  // Attempts on an adapter error (pykumo: 3).
  adapterAttempts: 3,
};

const MAX_BODY = 256 * 1024;

/** What went wrong, for the caller: `unreachable`, `auth`, `busy` or `malformed`. */
export class KumoError extends Error {
  constructor(kind, message) {
    super(message);
    this.name = 'KumoError';
    this.kind = kind;
  }

  get unreachable() {
    return this.kind === 'unreachable';
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** `{"c":{"a":{"b":{}}}}` for the path ['a', 'b'], with `leaf` at the end. */
export function wrap(path, leaf = {}) {
  let value = leaf;
  for (let index = path.length - 1; index >= 0; index -= 1) {
    value = { [path[index]]: value };
  }
  return { c: value };
}

/** The branch at `path` of an `r` answer, or undefined. */
export function pick(answer, path) {
  let value = answer?.r;
  for (const key of path) {
    if (!value || typeof value !== 'object') {
      return undefined;
    }
    value = value[key];
  }
  return value;
}

/** The adapter's own error in an answer, as a KumoError, or null. */
export function adapterError(answer) {
  const code = answer?._api_error;
  const text = JSON.stringify(answer ?? null);
  if (code === 'device_authentication_error') {
    return new KumoError('auth', 'The adapter refuses the key (device_authentication_error)');
  }
  if (code === 'serializer_error' || text.includes('__no_memory')) {
    return new KumoError('busy', `The adapter is short of memory (${code ?? '__no_memory'})`);
  }
  if (code !== undefined) {
    return new KumoError(
      'malformed',
      `The adapter answers an error (${String(code).slice(0, 60)})`,
    );
  }
  return null;
}

export class KumoClient {
  /**
   * @param {object} [options]
   * @param {object} [options.timings] CLIENT_TIMINGS overrides
   * @param {(host: string) => { hostname: string, port: number }} [options.resolve]
   *   where to reach an adapter (port 80; a test seam)
   */
  constructor({ timings, resolve } = {}) {
    this.timings = { ...CLIENT_TIMINGS, ...timings };
    this.resolve = resolve ?? ((host) => ({ hostname: host, port: 80 }));
    /** @type {Map<string, { tail: Promise<void>, lastEnd: number }>} one queue per adapter */
    this.gates = new Map();
  }

  /** Run `fn` when the adapter is free, a gap after its previous request. */
  async exclusive(host, fn) {
    let gate = this.gates.get(host);
    if (!gate) {
      gate = { tail: Promise.resolve(), lastEnd: 0 };
      this.gates.set(host, gate);
    }
    const previous = gate.tail;
    let release;
    gate.tail = new Promise((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      const wait = gate.lastEnd + this.timings.minGapMs - Date.now();
      if (wait > 0) {
        await sleep(wait);
      }
      return await fn();
    } finally {
      gate.lastEnd = Date.now();
      release();
    }
  }

  /**
   * One signed exchange, retried once on a transport error and a few times
   * on an adapter error. Resolves with the parsed answer.
   * @param {string} host adapter address
   * @param {{ password: string, cryptoSerial: string }} credentials as given (base64, hex)
   * @param {object} payload the `{"c": ...}` object
   * @param {{ attempts?: number }} [options] attempts on an adapter error
   */
  async send(host, credentials, payload, { attempts = this.timings.adapterAttempts } = {}) {
    const decoded = decodeCredentials(credentials);
    if (!decoded) {
      throw new KumoError('auth', 'Invalid key: base64 password and hex crypto serial expected');
    }
    const body = Buffer.from(JSON.stringify(payload), 'utf8');
    const token = signRequest(decoded, body);
    let transportRetried = false;
    for (let attempt = 1; ; attempt += 1) {
      let answer;
      try {
        answer = await this.exclusive(host, () => this.put(host, token, body));
      } catch (err) {
        if (err.kind === 'unreachable' && !transportRetried) {
          transportRetried = true;
          attempt -= 1;
          continue;
        }
        throw err;
      }
      const error = adapterError(answer);
      if (!error) {
        return answer;
      }
      if (error.kind === 'malformed' || attempt >= attempts) {
        throw error;
      }
      await sleep(this.timings.retryDelayMs);
    }
  }

  /**
   * Read the branch at `path`. When the adapter is too short of memory to
   * serialize it whole, read the `needed` attributes one by one (pykumo's
   * fallback) and merge them.
   */
  async read(host, credentials, path, needed = [], options = {}) {
    try {
      const answer = await this.send(host, credentials, wrap(path), options);
      return pick(answer, path);
    } catch (err) {
      if (err.kind !== 'busy' || needed.length === 0) {
        throw err;
      }
    }
    const merged = {};
    for (const attribute of needed) {
      const answer = await this.send(host, credentials, wrap([...path, attribute]));
      const value = pick(answer, [...path, attribute]);
      if (value !== undefined) {
        merged[attribute] = value;
      }
    }
    if (Object.keys(merged).length === 0) {
      throw new KumoError('busy', 'The adapter is short of memory');
    }
    return merged;
  }

  /** Write `values` in the branch at `path`. */
  async write(host, credentials, path, values) {
    await this.send(host, credentials, wrap(path, values));
  }

  /** The HTTP exchange itself. */
  put(host, token, body) {
    const { hostname, port } = this.resolve(host);
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (fn, value) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          fn(value);
        }
      };
      const req = httpRequest(
        {
          hostname,
          port,
          method: 'PUT',
          path: `/api?m=${token}`,
          headers: {
            Accept: 'application/json, text/plain, */*',
            'Content-Type': 'application/json',
            'Content-Length': body.length,
            Connection: 'close',
          },
          agent: false,
        },
        (res) => {
          const chunks = [];
          let size = 0;
          res.on('data', (chunk) => {
            size += chunk.length;
            if (size > MAX_BODY) {
              req.destroy();
              finish(reject, new KumoError('malformed', 'The adapter answer is too large'));
              return;
            }
            chunks.push(chunk);
          });
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8');
            try {
              finish(resolve, JSON.parse(text));
            } catch {
              finish(
                reject,
                new KumoError(
                  'malformed',
                  `The adapter answer is not JSON (HTTP ${res.statusCode})`,
                ),
              );
            }
          });
          res.on('error', (err) =>
            finish(reject, new KumoError('unreachable', `Connection lost: ${err.message}`)),
          );
        },
      );
      const timer = setTimeout(() => {
        req.destroy();
        finish(reject, new KumoError('unreachable', 'No answer from the adapter (timeout)'));
      }, this.timings.timeoutMs);
      req.on('error', (err) =>
        finish(
          reject,
          new KumoError('unreachable', `Cannot reach the adapter: ${err.code ?? err.message}`),
        ),
      );
      req.end(body);
    });
  }
}
