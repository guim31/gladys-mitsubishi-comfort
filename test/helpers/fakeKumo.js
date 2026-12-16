// -----------------------------------------------------------------------------
// A fake Kumo Wi-Fi adapter: a real HTTP server speaking the adapter protocol
// as pykumo uses it (PUT /api?m=<token>, `{"c": ...}` in, `{"r": ...}` out).
// It checks the token against its own password and crypto serial, answers
// `{"_api_error": "device_authentication_error"}` to a wrong one, and can be
// switched off, made to hang, or short of memory (`serializer_error`).
//
// Also runnable alone (Docker tests): `node scripts/fake-adapter.mjs <fixture> <port>`.
// -----------------------------------------------------------------------------

import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { decodeCredentials, signRequest } from '../../src/kumo/token.js';

export const FIXTURES = ['ductless-sensor', 'ductless-cool-only', 'ducted-mhk2'];

// Invented keys, one per fixture (base64 password, hex crypto serial).
export const KEYS = {
  'ductless-sensor': {
    password: 'ZmFrZS1wYXNzd29yZC1hMQ==',
    cryptoSerial: '0a1b2c3d4e5f60718293a4b5',
  },
  'ductless-cool-only': {
    password: 'ZmFrZS1wYXNzd29yZC1kNA==',
    cryptoSerial: '1122334455667788990011aa',
  },
  'ducted-mhk2': { password: 'ZmFrZS1wYXNzd29yZC1mNw==', cryptoSerial: 'cafebabe0123456789abcdef' },
};

export function loadFixture(name) {
  const tree = JSON.parse(
    readFileSync(new URL(`../fixtures/kumo/${name}.json`, import.meta.url), 'utf8'),
  );
  delete tree._comment;
  return tree;
}

const isEmptyObject = (value) =>
  value !== null &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.keys(value).length === 0;

/** Apply a `c` query to the tree: read the empty branches, write the values. */
export function applyQuery(tree, query) {
  const result = {};
  for (const [key, value] of Object.entries(query ?? {})) {
    if (isEmptyObject(value)) {
      result[key] = tree?.[key] === undefined ? null : structuredClone(tree[key]);
    } else if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      if (tree[key] === null || typeof tree[key] !== 'object') {
        tree[key] = {};
      }
      result[key] = applyQuery(tree[key], value);
    } else {
      tree[key] = value;
      result[key] = value;
    }
  }
  return result;
}

/** The path of a single-branch read (`{"a":{"b":{}}}` -> ['a', 'b']), or null. */
function readPath(query) {
  const path = [];
  let value = query;
  while (value && typeof value === 'object' && Object.keys(value).length === 1) {
    const [key] = Object.keys(value);
    path.push(key);
    value = value[key];
    if (isEmptyObject(value)) {
      return path;
    }
  }
  return null;
}

export class FakeKumo {
  /**
   * @param {string} fixture name in test/fixtures/kumo
   * @param {string} host the address the integration knows it by (192.0.2.x)
   */
  constructor(fixture, host, keys = KEYS[fixture]) {
    this.fixture = fixture;
    this.host = host;
    this.tree = loadFixture(fixture);
    this.keys = { ...keys };
    this.serial = this.tree.adapter.info.serialNumber;
    this.online = true;
    this.hang = false;
    // Answers `serializer_error` to this many requests reading more than one attribute.
    this.busyWholeReads = 0;
    // Answers `serializer_error` to every read of the adapter identity.
    this.busyInfo = false;
    // Answers this adapter error to every write (null: accepts them).
    this.writeError = null;
    this.requests = [];
    this.writes = [];
    this.inFlight = 0;
    this.maxInFlight = 0;
    this.server = null;
    this.port = null;
  }

  get status() {
    return this.tree.indoorUnit.status;
  }

  async start(port = 0, hostname = '127.0.0.1') {
    this.server = createServer((req, res) => this.handle(req, res));
    await new Promise((resolve) => this.server.listen(port, hostname, resolve));
    this.port = this.server.address().port;
    return this;
  }

  async close() {
    if (this.server) {
      this.server.closeAllConnections?.();
      await new Promise((resolve) => this.server.close(resolve));
      this.server = null;
    }
  }

  count(kind) {
    return this.requests.filter((entry) => entry.kind === kind).length;
  }

  handle(req, res) {
    if (!this.online) {
      req.socket.destroy();
      return;
    }
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      this.inFlight += 1;
      this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
      setTimeout(() => {
        this.inFlight -= 1;
        if (this.hang) {
          return; // never answers
        }
        const body = Buffer.concat(chunks);
        const reply = this.answer(req, body);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(reply));
      }, 2);
    });
  }

  answer(req, body) {
    const url = new URL(req.url, 'http://adapter');
    if (req.method !== 'PUT' || url.pathname !== '/api') {
      return { _api_error: 'invalid_request' };
    }
    const expected = signRequest(decodeCredentials(this.keys), body);
    if (url.searchParams.get('m') !== expected) {
      this.requests.push({ kind: 'refused' });
      return { _api_error: 'device_authentication_error' };
    }
    let query;
    try {
      query = JSON.parse(body.toString('utf8')).c;
    } catch {
      return { _api_error: 'serializer_error' };
    }
    const path = readPath(query);
    const isRead = path !== null;
    if (isRead && this.busyWholeReads > 0 && path.length === 2 && path[0] === 'indoorUnit') {
      this.busyWholeReads -= 1;
      this.requests.push({ kind: 'busy', query });
      return { _api_error: 'serializer_error' };
    }
    if (isRead && this.busyInfo && path[0] === 'adapter' && path[1] === 'info') {
      this.requests.push({ kind: 'busy', query });
      return { _api_error: 'serializer_error' };
    }
    if (!isRead && this.writeError) {
      this.requests.push({ kind: 'refusedWrite', query });
      return { _api_error: this.writeError };
    }
    this.requests.push({ kind: isRead ? 'read' : 'write', query });
    if (!isRead) {
      this.writes.push(query);
    }
    return { r: applyQuery(this.tree, query) };
  }
}
