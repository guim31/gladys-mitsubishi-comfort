// -----------------------------------------------------------------------------
// Request signature of the Kumo Wi-Fi adapter (PAC-USWHS002-WF and siblings).
//
// Every request is a PUT of a JSON body on `http://<adapter>/api?m=<token>`,
// where the token is a SHA-256 over a fixed 88-byte block mixing a constant,
// the SHA-256 of (unit password + body) and bytes of the unit's
// "crypto serial". Port of `PyKumoBase._token` from dlarrick/pykumo (MIT).
//
// The password (base64) and the crypto serial (hex) are per unit: the Kumo
// cloud hands them out, once, to the account owning the unit.
// -----------------------------------------------------------------------------

import { createHash } from 'node:crypto';

// pykumo's W_PARAM and S_PARAM.
const W_PARAM = Buffer.from(
  '44c73283b498d432ff25f5c8e06a016aef931e68f0a00ea710e36e6338fb22db',
  'hex',
);
const S_PARAM = 0;

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const HEX = /^[0-9a-fA-F]+$/;

/**
 * Decoded credentials of a unit, or null when they cannot be: the password
 * must be base64, the crypto serial hex of 9 bytes at least (byte 8 is used).
 * @param {{ password?: string, cryptoSerial?: string }} raw
 */
export function decodeCredentials(raw) {
  const password = typeof raw?.password === 'string' ? raw.password.trim() : '';
  const cryptoSerial = typeof raw?.cryptoSerial === 'string' ? raw.cryptoSerial.trim() : '';
  if (!BASE64.test(password) || password.length % 4 !== 0) {
    return null;
  }
  if (!HEX.test(cryptoSerial) || cryptoSerial.length % 2 !== 0 || cryptoSerial.length < 18) {
    return null;
  }
  return {
    password: Buffer.from(password, 'base64'),
    cryptoSerial: Buffer.from(cryptoSerial, 'hex'),
  };
}

/**
 * The `m` parameter of a request.
 * @param {{ password: Buffer, cryptoSerial: Buffer }} credentials decodeCredentials()
 * @param {Buffer} body the exact bytes sent
 */
export function signRequest(credentials, body) {
  const dataHash = createHash('sha256')
    .update(Buffer.concat([credentials.password, body]))
    .digest();
  const block = Buffer.alloc(88);
  W_PARAM.copy(block, 0, 0, 32);
  dataHash.copy(block, 32, 0, 32);
  block[64] = 0x08;
  block[65] = 0x40;
  block[66] = S_PARAM;
  const serial = credentials.cryptoSerial;
  block[79] = serial[8];
  serial.copy(block, 80, 4, 8);
  serial.copy(block, 84, 0, 4);
  return createHash('sha256').update(block).digest('hex');
}
