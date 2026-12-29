/**
 * Web Push with node:crypto only: the message encryption of RFC 8291 (content coding aes128gcm,
 * RFC 8188) and the VAPID header of RFC 8292.
 *
 * Nothing in this file logs, reads the environment or opens a connection: pushRequest() returns
 * what a request needs and the caller sends it. No error message holds a key, a secret or an
 * endpoint, so the messages are safe to log.
 */
import {
  createCipheriv,
  createECDH,
  createPrivateKey,
  hkdfSync,
  randomBytes,
  sign,
} from 'node:crypto';

/**
 * @typedef {object} VapidKeys
 * @property {string} publicKey base64url of the 65-byte uncompressed P-256 point.
 * @property {string} privateKey base64url of the 32-byte private scalar.
 */

/**
 * @typedef {object} SubscriptionKeys The keys of PushSubscription.toJSON().
 * @property {string} p256dh The browser's public key: base64url of a 65-byte uncompressed point.
 * @property {string} auth The browser's authentication secret: base64url of 16 bytes.
 */

/**
 * @typedef {object} LocalKeys
 * @property {Uint8Array} publicKey 65 bytes, the uncompressed point.
 * @property {Uint8Array} privateKey 32 bytes, the scalar.
 */

/**
 * @typedef {object} EncryptOptions Fixed values, for tests only.
 * @property {Uint8Array} [salt] 16 bytes. Random when left out.
 * @property {LocalKeys} [localKeys] The sender's key pair. A new one when left out.
 */

/**
 * @typedef {object} Vapid
 * @property {string} subject How the push service can reach the sender: mailto: or https:.
 * @property {string} publicKey base64url of the 65-byte uncompressed P-256 point.
 * @property {string} privateKey base64url of the 32-byte private scalar.
 */

/**
 * @typedef {object} Subscription
 * @property {string} endpoint The https URL the push service gave the browser.
 * @property {string} p256dh
 * @property {string} auth
 */

/** @typedef {'very-low' | 'low' | 'normal' | 'high'} Urgency */

/**
 * @typedef {object} PushOptions
 * @property {number} [ttl] Seconds the push service keeps an undelivered message. Default 86400.
 * @property {Urgency} [urgency]
 * @property {string} [topic] A newer message with the same topic replaces an undelivered one.
 * @property {number} [nowMs] The time the token counts from. Default Date.now().
 */

/**
 * @typedef {object} PushRequest
 * @property {string} url
 * @property {'POST'} method
 * @property {Record<string, string>} headers
 * @property {Buffer} body
 */

/** The name node:crypto has for P-256. */
const CURVE = 'prime256v1';
const PUBLIC_KEY_BYTES = 65;
const PRIVATE_KEY_BYTES = 32;
const AUTH_BYTES = 16;
const SALT_BYTES = 16;
const TAG_BYTES = 16;

/** RFC 8188 header: salt, record size (4 bytes), key id length (1 byte), key id. 86 bytes here. */
const HEADER_BYTES = SALT_BYTES + 4 + 1 + PUBLIC_KEY_BYTES;
const RECORD_SIZE = 4096;

/** A push service need not take a larger body (RFC 8030 section 7.2). */
const MAX_BODY_BYTES = 4096;

/** What is left for the message after the header, one delimiter byte and the tag: 3993 bytes. */
const MAX_PAYLOAD_BYTES = MAX_BODY_BYTES - HEADER_BYTES - 1 - TAG_BYTES;

/** A token is good for 12 hours. RFC 8292 allows 24: half of it leaves room for a wrong clock. */
const TOKEN_SECONDS = 12 * 60 * 60;
const DEFAULT_TTL_SECONDS = 86400;

/** @type {readonly string[]} */
const URGENCIES = ['very-low', 'low', 'normal', 'high'];

/**
 * @param {Uint8Array} bytes
 * @returns {string}
 */
function toBase64Url(bytes) {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64url');
}

/**
 * @param {unknown} value
 * @param {string} name What to call the value in an error message.
 * @returns {Buffer}
 */
function fromBase64Url(value, name) {
  // Buffer skips the characters it does not know, so the check is done here.
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+={0,2}$/.test(value)) {
    throw new Error(`${name} must be a base64url string`);
  }
  return Buffer.from(value, 'base64url');
}

/**
 * @param {Uint8Array} bytes
 * @param {number} length
 * @param {string} name
 */
function assertLength(bytes, length, name) {
  if (bytes.length !== length) {
    throw new Error(`${name} must be ${length} bytes, got ${bytes.length}`);
  }
}

/**
 * @param {Uint8Array} point
 * @param {string} name
 */
function assertPublicKey(point, name) {
  if (point.length !== PUBLIC_KEY_BYTES || point[0] !== 0x04) {
    throw new Error(
      `${name} must be a ${PUBLIC_KEY_BYTES}-byte uncompressed P-256 point starting with 0x04, got ${point.length} bytes`,
    );
  }
}

/**
 * The key pair of a private scalar. Throws when the public key given with it is not its own:
 * a pair that does not match makes a message or a token that nothing accepts.
 *
 * @param {Uint8Array} privateKey
 * @param {Uint8Array} publicKey
 * @param {string} name Whose pair it is: "VAPID" or "local".
 * @returns {import('node:crypto').ECDH}
 */
function keyPair(privateKey, publicKey, name) {
  assertPublicKey(publicKey, `The ${name} public key`);
  assertLength(privateKey, PRIVATE_KEY_BYTES, `The ${name} private key`);
  const ecdh = createECDH(CURVE);
  try {
    ecdh.setPrivateKey(privateKey);
  } catch {
    throw new Error(`The ${name} private key is not a valid P-256 private key`);
  }
  if (!ecdh.getPublicKey().equals(publicKey)) {
    throw new Error(`The ${name} public key does not belong to the ${name} private key`);
  }
  return ecdh;
}

/**
 * @param {string | Uint8Array} payload
 * @returns {Buffer}
 */
function payloadBytes(payload) {
  if (typeof payload === 'string') return Buffer.from(payload, 'utf8');
  if (payload instanceof Uint8Array) {
    return Buffer.from(payload.buffer, payload.byteOffset, payload.byteLength);
  }
  throw new Error('The payload must be a string or a Uint8Array');
}

/**
 * The origin of a push endpoint, which is the audience of the token.
 *
 * @param {string} endpoint
 * @returns {string}
 */
function endpointOrigin(endpoint) {
  const url = typeof endpoint === 'string' ? URL.parse(endpoint) : null;
  if (url?.protocol !== 'https:') {
    throw new Error('The endpoint must be an https URL');
  }
  return url.origin;
}

/**
 * A new VAPID key pair. base64url (no padding) of a new P-256 pair: publicKey is the 65-byte
 * uncompressed point, privateKey the 32-byte scalar.
 *
 * @returns {VapidKeys}
 */
export function generateVapidKeys() {
  const ecdh = createECDH(CURVE);
  const publicKey = ecdh.generateKeys();
  // The scalar comes without its leading zero bytes, so it is put back to 32 bytes.
  const scalar = ecdh.getPrivateKey();
  const privateKey = Buffer.alloc(PRIVATE_KEY_BYTES);
  scalar.copy(privateKey, PRIVATE_KEY_BYTES - scalar.length);
  return { publicKey: toBase64Url(publicKey), privateKey: toBase64Url(privateKey) };
}

/**
 * One aes128gcm record (RFC 8188 header + ciphertext), ready to be the POST body.
 *
 * The subscription keys are base64url exactly as PushSubscription.toJSON() gives them.
 * options.salt and options.localKeys exist only so tests can use the fixed values of the RFC:
 * when left out, fresh random values are used, as every real message must.
 *
 * @param {string | Uint8Array} payload A string is sent as UTF-8.
 * @param {SubscriptionKeys} keys
 * @param {EncryptOptions} [options]
 * @returns {Buffer}
 */
export function encrypt(payload, keys, options = {}) {
  const plaintext = payloadBytes(payload);
  if (plaintext.length > MAX_PAYLOAD_BYTES) {
    throw new Error(
      `The payload is ${plaintext.length} bytes: more than ${MAX_PAYLOAD_BYTES} would make a body over ${MAX_BODY_BYTES} bytes`,
    );
  }

  const uaPublic = fromBase64Url(keys.p256dh, 'p256dh');
  assertPublicKey(uaPublic, 'p256dh');
  const authSecret = fromBase64Url(keys.auth, 'auth');
  assertLength(authSecret, AUTH_BYTES, 'auth');

  const salt = options.salt ? Buffer.from(options.salt) : randomBytes(SALT_BYTES);
  assertLength(salt, SALT_BYTES, 'The salt');

  /** @type {import('node:crypto').ECDH} */
  let ecdh;
  /** @type {Buffer} */
  let asPublic;
  if (options.localKeys) {
    asPublic = Buffer.from(options.localKeys.publicKey);
    ecdh = keyPair(options.localKeys.privateKey, asPublic, 'local');
  } else {
    ecdh = createECDH(CURVE);
    asPublic = ecdh.generateKeys();
  }

  /** @type {Buffer} */
  let ecdhSecret;
  try {
    ecdhSecret = ecdh.computeSecret(uaPublic);
  } catch {
    throw new Error('p256dh is not a point on the P-256 curve');
  }

  // RFC 8291 section 3.4: the shared secret and the authentication secret make the keying
  // material, then RFC 8188 section 2 makes the key and the nonce from it and the salt.
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]);
  const ikm = Buffer.from(hkdfSync('sha256', ecdhSecret, authSecret, keyInfo, 32));
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, 'Content-Encoding: aes128gcm\0', 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, 'Content-Encoding: nonce\0', 12));

  // One record, which is also the last: the message, then the delimiter 0x02, and no padding.
  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext),
    cipher.update(Buffer.from([0x02])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);

  const header = Buffer.alloc(HEADER_BYTES);
  salt.copy(header, 0);
  header.writeUInt32BE(RECORD_SIZE, SALT_BYTES);
  header.writeUInt8(PUBLIC_KEY_BYTES, SALT_BYTES + 4);
  asPublic.copy(header, SALT_BYTES + 5);

  return Buffer.concat([header, ciphertext]);
}

/**
 * The Authorization header value: `vapid t=<ES256 JWT>, k=<publicKey>`. aud is the origin of
 * the endpoint, exp is now plus 12 hours, sub is the subject.
 *
 * @param {string} endpoint
 * @param {Vapid} vapid
 * @param {number} [nowMs] Default Date.now().
 * @returns {string}
 */
export function vapidHeader(endpoint, vapid, nowMs = Date.now()) {
  const audience = endpointOrigin(endpoint);
  const { subject } = vapid;
  if (typeof subject !== 'string' || !/^(mailto:|https:\/\/)\S+$/.test(subject)) {
    throw new Error('The VAPID subject must be a mailto: or https: address with no spaces');
  }
  if (!Number.isFinite(nowMs)) {
    throw new Error('nowMs must be a time in milliseconds');
  }

  const publicKey = fromBase64Url(vapid.publicKey, 'The VAPID public key');
  const privateKey = fromBase64Url(vapid.privateKey, 'The VAPID private key');
  keyPair(privateKey, publicKey, 'VAPID');

  const key = createPrivateKey({
    format: 'jwk',
    key: {
      kty: 'EC',
      crv: 'P-256',
      d: toBase64Url(privateKey),
      x: toBase64Url(publicKey.subarray(1, 33)),
      y: toBase64Url(publicKey.subarray(33)),
    },
  });

  const head = { typ: 'JWT', alg: 'ES256' };
  const claims = { aud: audience, exp: Math.floor(nowMs / 1000) + TOKEN_SECONDS, sub: subject };
  const signingInput = [head, claims]
    .map((part) => toBase64Url(Buffer.from(JSON.stringify(part))))
    .join('.');
  // A JWT carries the signature as r and s side by side (64 bytes), not as DER.
  const signature = sign('sha256', Buffer.from(signingInput), {
    key,
    dsaEncoding: 'ieee-p1363',
  });

  return `vapid t=${signingInput}.${toBase64Url(signature)}, k=${toBase64Url(publicKey)}`;
}

/**
 * Everything needed for fetch(): never performs the request itself.
 *
 * The headers are Authorization, Content-Encoding: aes128gcm, Content-Type:
 * application/octet-stream and TTL, with Urgency and Topic only when given.
 *
 * @param {Subscription} subscription
 * @param {string | Uint8Array} payload
 * @param {Vapid} vapid
 * @param {PushOptions} [options]
 * @returns {PushRequest}
 */
export function pushRequest(subscription, payload, vapid, options = {}) {
  const { ttl = DEFAULT_TTL_SECONDS, urgency, topic, nowMs } = options;
  if (!Number.isSafeInteger(ttl) || ttl < 0) {
    throw new Error('ttl must be a whole number of seconds, zero or more');
  }
  if (urgency !== undefined && !URGENCIES.includes(urgency)) {
    throw new Error(`urgency must be one of: ${URGENCIES.join(', ')}`);
  }
  // RFC 8030 section 5.4: at most 32 characters of the base64url alphabet.
  if (topic !== undefined && (typeof topic !== 'string' || !/^[A-Za-z0-9_-]{1,32}$/.test(topic))) {
    throw new Error('topic must be 1 to 32 characters of A-Z, a-z, 0-9, "-" and "_"');
  }

  /** @type {Record<string, string>} */
  const headers = {
    Authorization: vapidHeader(subscription.endpoint, vapid, nowMs),
    'Content-Encoding': 'aes128gcm',
    'Content-Type': 'application/octet-stream',
    TTL: String(ttl),
  };
  if (urgency !== undefined) headers.Urgency = urgency;
  if (topic !== undefined) headers.Topic = topic;

  return {
    url: subscription.endpoint,
    method: 'POST',
    headers,
    body: encrypt(payload, subscription),
  };
}
