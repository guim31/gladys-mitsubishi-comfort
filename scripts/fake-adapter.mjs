// -----------------------------------------------------------------------------
// One fake Kumo adapter (test/helpers/fakeKumo.js) on a port, for manual and
// Docker tests: `node scripts/fake-adapter.mjs <fixture> [port] [password] [cryptoSerial]`.
// Not part of the image.
// -----------------------------------------------------------------------------

import { FakeKumo, KEYS } from '../test/helpers/fakeKumo.js';

const [fixture = 'ductless-sensor', port = '80', password, cryptoSerial] = process.argv.slice(2);
const keys = password && cryptoSerial ? { password, cryptoSerial } : KEYS[fixture];
const fake = new FakeKumo(fixture, '0.0.0.0', keys);
await fake.start(Number(port), '0.0.0.0');
console.log(`Fake Kumo adapter ${fixture} (serial ${fake.serial}) on port ${fake.port}`);
process.on('SIGTERM', () => process.exit(0));
