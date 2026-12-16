// -----------------------------------------------------------------------------
// A fake Kumo cloud (the v3 API of the Mitsubishi Comfort app), as pykumo 0.5
// talks to it: login, sites, zones, device status (crypto serial), and the
// Socket.IO long-polling session where `force_adapter_request` makes it send
// `adapter_update` events carrying the unit passwords. Answer shapes from
// pykumo's Cloud_api_v3.md; the socket host pins its session with a cookie.
// -----------------------------------------------------------------------------

import { createServer } from 'node:http';

const b64url = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
export const ACCESS_TOKEN = `${b64url({ alg: 'HS256' })}.${b64url({ id: 4242 })}.signature`;

export class FakeCloud {
  /**
   * @param {object} options
   * @param {string} options.username
   * @param {string} options.password
   * @param {Array<{ serial: string, label: string, password: string, cryptoSerial: string }>} options.units
   */
  constructor({ username = 'user@example.com', password = 'kumo-secret', units = [] } = {}) {
    this.username = username;
    this.password = password;
    this.units = units;
    this.sendPasswords = true;
    this.calls = [];
    this.sessions = new Map();
  }

  async start() {
    this.server = createServer((req, res) => this.handle(req, res));
    await new Promise((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    this.url = `http://127.0.0.1:${this.server.address().port}`;
    return this;
  }

  async close() {
    this.server.closeAllConnections?.();
    await new Promise((resolve) => this.server.close(resolve));
  }

  settings() {
    return {
      baseUrl: this.url,
      socketUrl: this.url,
      passwordTimeoutMs: 600,
      pollTimeoutMs: 300,
      requestTimeoutMs: 2000,
    };
  }

  handle(req, res) {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      const url = new URL(req.url, this.url);
      this.calls.push(`${req.method} ${url.pathname}`);
      const json = (status, value, headers = {}) => {
        res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
        res.end(JSON.stringify(value));
      };
      const text = (status, value, headers = {}) => {
        res.writeHead(status, { 'Content-Type': 'text/plain', ...headers });
        res.end(value);
      };
      if (url.pathname === '/socket.io/') {
        this.socket(req, url, body, text);
        return;
      }
      if (!req.headers['x-app-version']) {
        json(400, { message: 'x-app-version required' });
        return;
      }
      if (url.pathname === '/v3/login' && req.method === 'POST') {
        const login = JSON.parse(body || '{}');
        if (login.username !== this.username || login.password !== this.password) {
          json(401, { message: 'Invalid credentials' });
          return;
        }
        json(200, { id: 'acc', token: { access: ACCESS_TOKEN, refresh: 'refresh-token' } });
        return;
      }
      if (req.headers.authorization !== `Bearer ${ACCESS_TOKEN}`) {
        json(401, { message: 'Unauthorized' });
        return;
      }
      if (url.pathname === '/v3/sites/') {
        json(200, [{ id: 'site-1', name: 'Home', isActive: true }]);
        return;
      }
      if (url.pathname === '/v3/sites/site-1/zones') {
        json(
          200,
          this.units.map((unit, index) => ({
            id: `zone-${index}`,
            name: unit.label,
            isActive: true,
            adapter: { id: `adapter-${index}`, deviceSerial: unit.serial, connected: true },
          })),
        );
        return;
      }
      const status = url.pathname.match(/^\/v3\/devices\/([^/]+)\/status$/);
      if (status) {
        const unit = this.units.find((entry) => entry.serial === decodeURIComponent(status[1]));
        json(
          unit ? 200 : 404,
          unit ? { deviceSerial: unit.serial, cryptoSerial: unit.cryptoSerial } : {},
        );
        return;
      }
      json(404, {});
    });
  }

  socket(req, url, body, text) {
    if (req.headers.authorization !== `Bearer ${ACCESS_TOKEN}`) {
      text(401, 'unauthorized');
      return;
    }
    const sid = url.searchParams.get('sid');
    if (!sid) {
      const id = `sid-${this.sessions.size + 1}`;
      this.sessions.set(id, { queue: [], subscribed: false });
      text(200, `0${JSON.stringify({ sid: id, pingInterval: 25000, pingTimeout: 20000 })}`, {
        'Set-Cookie': `AWSALB=pin-${id}; Path=/`,
      });
      return;
    }
    const session = this.sessions.get(sid);
    if (!session || req.headers.cookie !== `AWSALB=pin-${sid}`) {
      text(400, 'unknown session');
      return;
    }
    if (req.method === 'POST') {
      for (const message of body.split('\x1e')) {
        if (message === '40') {
          session.queue.push('40{"sid":"ns"}');
        } else if (message.startsWith('42')) {
          const [event, serial] = JSON.parse(message.slice(2));
          if (event === 'subscribe') {
            session.subscribed = true;
          }
          if (event === 'force_adapter_request' && this.sendPasswords && session.subscribed) {
            const unit = this.units.find((entry) => entry.serial === serial);
            if (unit) {
              session.queue.push(
                `42${JSON.stringify(['adapter_update', { deviceSerial: serial, password: unit.password }])}`,
              );
            }
          }
        }
      }
      text(200, 'ok');
      return;
    }
    setTimeout(() => {
      const messages = session.queue.splice(0);
      text(200, messages.length > 0 ? messages.join('\x1e') : '2');
    }, 20);
  }
}
