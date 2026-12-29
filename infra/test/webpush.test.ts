import assert from 'node:assert/strict';
import {
  createDecipheriv,
  createECDH,
  createHmac,
  createPublicKey,
  randomBytes,
  verify,
} from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';

import {
  encrypt,
  generateVapidKeys,
  pushRequest,
  vapidHeader,
} from '../functions/newsletter/webpush.mjs';

/**
 * The worked example of RFC 8291, section 5 and Appendix A, copied from
 * https://www.rfc-editor.org/rfc/rfc8291.txt. The RFC breaks its long values over lines and
 * says the whitespace can be removed: each piece of a line is one string here.
 */
const rfc8291 = {
  plaintext: 'When I grow up, I want to be a watermelon',
  plaintextBase64Url: 'V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24',
  asPublic: [
    'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIg',
    'Dll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  ].join(''),
  asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  uaPublic: [
    'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-',
    'JvLexhqUzORcx',
    'aOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  ].join(''),
  uaPrivate: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  authSecret: 'BTBZMqHH6r4Tts7J_aSIgg',
  header: [
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z',
    '9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml',
    'mlMoZIIgDll6e3vCYLocInmYWAmS6Tlz',
    'AC8wEqKK6PBru3jl7A8',
  ].join(''),
  ciphertext: [
    '8pfeW0KbunFT06SuDKoJH9Ql87S1QUrd',
    'irN6GcG7sFz1y1sqLgVi1VhjVkHsUoEs',
    'bI_0LpXMuGvnzQ',
  ].join(''),
  body: [
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml',
    'mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT',
    'pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
  ].join(''),
};

/**
 * The example of RFC 8292, section 2.4, copied from https://www.rfc-editor.org/rfc/rfc8292.txt.
 * The RFC does not print the private key of this example.
 */
const rfc8292 = {
  endpoint: 'https://push.example.net/p/JzLQ3raZJfFBR0aqvOMsLrt54w4rJUsV',
  token: [
    'eyJ0eXAiOiJKV1QiLCJhbGciOiJFUzI1NiJ9.eyJhdWQiOiJodHRwczovL3',
    'B1c2guZXhhbXBsZS5uZXQiLCJleHAiOjE0NTM1MjM3NjgsInN1YiI6Im1ha',
    'Wx0bzpwdXNoQGV4YW1wbGUuY29tIn0.i3CYb7t4xfxCDquptFOepC9GAu_H',
    'LGkMlMuCGSK2rpiUfnK9ojFwDXb1JrErtmysazNjjvW2L9OkSSHzvoD1oA',
  ].join(''),
  publicKey: [
    'BA1Hxzyi1RUM1b5wjxsn7nGxAszw2u61m164i3MrAIxHF6YK5h4SDYic-dR',
    'uU_RCPCfA5aq9ojSwk5Y2EmClBPs',
  ].join(''),
  aud: 'https://push.example.net',
  exp: 1453523768,
  sub: 'mailto:push@example.com',
};

const ENDPOINT = 'https://push.example.net/push/JzLQ3raZJfFBR0aqvOMsLrt54w4rJUsV';
const HOUR = 60 * 60;

const bytes = (base64Url: string): Buffer => Buffer.from(base64Url, 'base64url');
const text = (data: Uint8Array): string => Buffer.from(data).toString('base64url');

interface Receiver {
  privateKey: Buffer;
  publicKey: Buffer;
  auth: Buffer;
  /** What the browser hands over: PushSubscription.toJSON().keys. */
  keys: { p256dh: string; auth: string };
}

/** A browser's side of a subscription: a P-256 key pair and a 16-byte authentication secret. */
function newReceiver(): Receiver {
  const ecdh = createECDH('prime256v1');
  const publicKey = ecdh.generateKeys();
  // node:crypto leaves out the leading zero bytes of a private key: it is put back to 32 bytes.
  const scalar = ecdh.getPrivateKey();
  const privateKey = Buffer.alloc(32);
  scalar.copy(privateKey, 32 - scalar.length);
  const auth = randomBytes(16);
  return { privateKey, publicKey, auth, keys: { p256dh: text(publicKey), auth: text(auth) } };
}

function hmac(key: Uint8Array, ...data: Uint8Array[]): Buffer {
  const hash = createHmac('sha256', key);
  for (const part of data) hash.update(part);
  return hash.digest();
}

/**
 * What a browser does with a push message: RFC 8291 section 3.4, with each HKDF step written out
 * as the HMAC the RFC shows. The module uses hkdfSync, so this is a second way to the same keys.
 */
function decrypt(body: Buffer, receiver: Pick<Receiver, 'privateKey' | 'publicKey' | 'auth'>) {
  const salt = body.subarray(0, 16);
  const keyIdLength = body.readUInt8(20);
  const asPublic = body.subarray(21, 21 + keyIdLength);
  const record = body.subarray(21 + keyIdLength);

  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(receiver.privateKey);
  const ecdhSecret = ecdh.computeSecret(asPublic);

  const one = Buffer.from([0x01]);
  const prkKey = hmac(receiver.auth, ecdhSecret);
  const ikm = hmac(prkKey, Buffer.from('WebPush: info\0'), receiver.publicKey, asPublic, one);
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0'), one).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0'), one).subarray(0, 12);

  const decipher = createDecipheriv('aes-128-gcm', cek, nonce);
  decipher.setAuthTag(record.subarray(record.length - 16));
  const padded = Buffer.concat([
    decipher.update(record.subarray(0, record.length - 16)),
    decipher.final(),
  ]);

  // The message ends with the delimiter of a last record, 0x02, and then any number of zeros.
  let end = padded.length;
  while (end > 0 && padded[end - 1] === 0) end -= 1;
  assert.equal(padded[end - 1], 0x02, 'the delimiter of a last record');
  return padded.subarray(0, end - 1);
}

interface VapidParts {
  head: any;
  claims: any;
  signingInput: string;
  signature: Buffer;
  k: string;
}

function readVapid(header: string): VapidParts {
  const match = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(header);
  assert.ok(match, 'the header reads "vapid t=<JWT>, k=<public key>"');
  const [, head, claims, signature, k] = match;
  return {
    head: JSON.parse(bytes(head).toString('utf8')),
    claims: JSON.parse(bytes(claims).toString('utf8')),
    signingInput: `${head}.${claims}`,
    signature: bytes(signature),
    k,
  };
}

/** ES256 as a JWT carries it: SHA-256, and the signature as r and s side by side. */
function verifies(parts: VapidParts, publicKey: string): boolean {
  const point = bytes(publicKey);
  const key = createPublicKey({
    format: 'jwk',
    key: { kty: 'EC', crv: 'P-256', x: text(point.subarray(1, 33)), y: text(point.subarray(33)) },
  });
  return verify(
    'sha256',
    Buffer.from(parts.signingInput),
    { key, dsaEncoding: 'ieee-p1363' },
    parts.signature,
  );
}

/** Runs it, and gives back the error after checking it is a plain Error with a clear message. */
function plainError(run: () => unknown, message: RegExp): Error {
  let caught: unknown;
  try {
    run();
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof Error, `it throws (${message})`);
  assert.equal(caught.constructor, Error, 'a plain Error, not a subclass');
  assert.match(caught.message, message);
  return caught;
}

function newVapid() {
  return { subject: 'mailto:push@example.com', ...generateVapidKeys() };
}

test('the worked example of RFC 8291 comes out byte for byte', () => {
  assert.equal(bytes(rfc8291.plaintextBase64Url).toString('utf8'), rfc8291.plaintext);
  assert.deepEqual(
    Buffer.concat([bytes(rfc8291.header), bytes(rfc8291.ciphertext)]),
    bytes(rfc8291.body),
    'Appendix A and section 5 of the RFC are copied alike',
  );

  const keys = { p256dh: rfc8291.uaPublic, auth: rfc8291.authSecret };
  const options = {
    salt: bytes(rfc8291.salt),
    localKeys: { publicKey: bytes(rfc8291.asPublic), privateKey: bytes(rfc8291.asPrivate) },
  };

  const body = encrypt(rfc8291.plaintext, keys, options);
  assert.equal(body.length, 144);
  assert.equal(text(body), rfc8291.body);
  assert.equal(text(body.subarray(0, 86)), rfc8291.header);
  assert.equal(text(body.subarray(86)), rfc8291.ciphertext);

  const fromBytes = encrypt(new Uint8Array(bytes(rfc8291.plaintextBase64Url)), keys, options);
  assert.equal(text(fromBytes), rfc8291.body, 'the same message given as bytes');
});

test('the receiver of the RFC 8291 example reads its message', () => {
  // This proves the decrypt() of this file on the body the RFC prints, before it is trusted below.
  const message = decrypt(bytes(rfc8291.body), {
    privateKey: bytes(rfc8291.uaPrivate),
    publicKey: bytes(rfc8291.uaPublic),
    auth: bytes(rfc8291.authSecret),
  });
  assert.equal(message.toString('utf8'), rfc8291.plaintext);
});

test('a message goes round: encrypted here, decrypted with the key of the receiver', () => {
  const receiver = newReceiver();

  const words = JSON.stringify({ title: 'Namaste, café', body: 'A new video is out', n: 1 });
  assert.equal(decrypt(encrypt(words, receiver.keys), receiver).toString('utf8'), words);

  const data = randomBytes(300);
  assert.deepEqual(decrypt(encrypt(data, receiver.keys), receiver), data);

  // A view into a larger buffer is read from its own start to its own end.
  const view = new Uint8Array(data.buffer, data.byteOffset + 7, 100);
  assert.deepEqual(decrypt(encrypt(view, receiver.keys), receiver), data.subarray(7, 107));

  assert.equal(decrypt(encrypt('', receiver.keys), receiver).length, 0, 'an empty message');

  const other = newReceiver();
  assert.throws(
    () => decrypt(encrypt(words, receiver.keys), other),
    'nobody else can read the message',
  );
  assert.throws(
    () => decrypt(encrypt(words, receiver.keys), { ...receiver, auth: other.auth }),
    'the authentication secret is part of the key',
  );
});

test('the body starts with the header: salt, record size, key id length, key id', () => {
  const receiver = newReceiver();
  const sender = newReceiver();
  const salt = randomBytes(16);
  const message = 'A new video is out';

  const body = encrypt(message, receiver.keys, {
    salt,
    localKeys: { publicKey: sender.publicKey, privateKey: sender.privateKey },
  });

  assert.deepEqual(body.subarray(0, 16), salt, 'salt, 16 bytes');
  assert.equal(body.readUInt32BE(16), 4096, 'record size, 4 bytes');
  assert.equal(body.readUInt8(20), 65, 'key id length, 1 byte');
  assert.deepEqual(body.subarray(21, 86), sender.publicKey, 'key id: the public key of the sender');
  assert.equal(body[21], 0x04, 'an uncompressed point');
  assert.equal(
    body.length,
    86 + Buffer.byteLength(message) + 1 + 16,
    'then the message, one delimiter byte and the 16-byte tag',
  );
  assert.equal(decrypt(body, receiver).toString('utf8'), message);
});

test('every message gets a new salt and a new key pair', () => {
  const receiver = newReceiver();
  const first = encrypt('the same words', receiver.keys);
  const second = encrypt('the same words', receiver.keys);

  assert.notDeepEqual(first.subarray(0, 16), second.subarray(0, 16), 'salt');
  assert.notDeepEqual(first.subarray(21, 86), second.subarray(21, 86), 'key id');
  assert.notDeepEqual(first.subarray(86), second.subarray(86), 'ciphertext');
  assert.equal(first.readUInt32BE(16), 4096);
  assert.equal(first.readUInt8(20), 65);
  assert.equal(first[21], 0x04);
});

test('a new VAPID pair is a 65-byte point and its 32-byte scalar, in base64url', () => {
  // One scalar in 256 starts with a zero byte, which node:crypto leaves out. Enough rounds to
  // meet a few of them: each must still come back as 32 bytes, zero first.
  for (let round = 0; round < 1500; round += 1) {
    const { publicKey, privateKey } = generateVapidKeys();
    assert.match(publicKey, /^[A-Za-z0-9_-]{87}$/, 'no padding');
    assert.match(privateKey, /^[A-Za-z0-9_-]{43}$/, 'no padding');
    assert.equal(bytes(publicKey).length, 65);
    assert.equal(bytes(publicKey)[0], 0x04);
    assert.equal(bytes(privateKey).length, 32);

    const ecdh = createECDH('prime256v1');
    ecdh.setPrivateKey(bytes(privateKey));
    assert.equal(text(ecdh.getPublicKey()), publicKey, 'the point belongs to the scalar');
  }
  assert.notEqual(generateVapidKeys().privateKey, generateVapidKeys().privateKey);
});

test('the VAPID header carries a token that the public key verifies', () => {
  const vapid = newVapid();
  const nowMs = Date.UTC(2027, 0, 15, 9, 30);
  const parts = readVapid(vapidHeader(ENDPOINT, vapid, nowMs));

  assert.deepEqual(parts.head, { typ: 'JWT', alg: 'ES256' });
  assert.equal(parts.signature.length, 64, 'r and s side by side, not DER');
  assert.equal(verifies(parts, vapid.publicKey), true);
  assert.equal(verifies(parts, generateVapidKeys().publicKey), false, 'and no other key does');
  assert.equal(parts.k, vapid.publicKey);

  assert.deepEqual(Object.keys(parts.claims).sort(), ['aud', 'exp', 'sub']);
  assert.equal(parts.claims.aud, 'https://push.example.net', 'the origin of the endpoint');
  assert.equal(parts.claims.sub, vapid.subject);
  assert.equal(Number.isInteger(parts.claims.exp), true, 'whole seconds');
  assert.ok(parts.claims.exp > nowMs / 1000, 'not yet over');
  assert.ok(parts.claims.exp <= nowMs / 1000 + 12 * HOUR, 'at most 12 hours ahead');
  assert.ok(parts.claims.exp <= nowMs / 1000 + 24 * HOUR, 'RFC 8292 allows no more than 24');
});

test('the token counts from the clock when no time is given', () => {
  const before = Date.now() / 1000;
  const { claims } = readVapid(vapidHeader(ENDPOINT, newVapid()));
  const after = Date.now() / 1000;
  assert.ok(claims.exp > before && claims.exp <= after + 12 * HOUR);
});

test('the audience is the origin of the endpoint, whatever its path', () => {
  const vapid = newVapid();
  for (const [endpoint, origin] of [
    ['https://fcm.googleapis.com/fcm/send/abc:def', 'https://fcm.googleapis.com'],
    [
      'https://updates.push.services.mozilla.com/wpush/v2/abc?x=1',
      'https://updates.push.services.mozilla.com',
    ],
    ['https://push.example.net:443/push/abc', 'https://push.example.net'],
    ['https://push.example.net:8443/push/abc', 'https://push.example.net:8443'],
  ]) {
    assert.equal(readVapid(vapidHeader(endpoint, vapid)).claims.aud, origin, endpoint);
  }
});

test('the token is laid out like the example of RFC 8292', () => {
  // The header the RFC prints passes the check used above, so that check is the one of the RFC.
  const example = readVapid(`vapid t=${rfc8292.token}, k=${rfc8292.publicKey}`);
  assert.equal(verifies(example, rfc8292.publicKey), true);
  assert.deepEqual(example.head, { typ: 'JWT', alg: 'ES256' });
  assert.deepEqual(example.claims, { aud: rfc8292.aud, exp: rfc8292.exp, sub: rfc8292.sub });

  // Without the private key of the RFC the signature cannot be the same. The signed text can:
  // the same endpoint and subject, 12 hours before the token of the RFC runs out.
  const vapid = { ...generateVapidKeys(), subject: rfc8292.sub };
  const ours = readVapid(vapidHeader(rfc8292.endpoint, vapid, (rfc8292.exp - 12 * HOUR) * 1000));
  assert.equal(ours.signingInput, example.signingInput);
  assert.equal(verifies(ours, vapid.publicKey), true);
});

test('a push request has the headers a push service asks for', () => {
  const receiver = newReceiver();
  const vapid = newVapid();
  const subscription = { endpoint: ENDPOINT, ...receiver.keys };
  const nowMs = Date.UTC(2027, 0, 15, 9, 30);

  const request = pushRequest(subscription, 'A new video is out', vapid, { nowMs });

  assert.equal(request.url, ENDPOINT);
  assert.equal(request.method, 'POST');
  assert.deepEqual(Object.keys(request.headers).sort(), [
    'Authorization',
    'Content-Encoding',
    'Content-Type',
    'TTL',
  ]);
  assert.equal(request.headers['Content-Encoding'], 'aes128gcm');
  assert.equal(request.headers['Content-Type'], 'application/octet-stream');
  assert.equal(request.headers.TTL, '86400', 'a day, unless asked otherwise');

  const parts = readVapid(request.headers.Authorization);
  assert.equal(verifies(parts, vapid.publicKey), true);
  assert.equal(parts.claims.aud, 'https://push.example.net');
  assert.equal(parts.claims.exp, nowMs / 1000 + 12 * HOUR);

  assert.ok(Buffer.isBuffer(request.body));
  assert.equal(decrypt(request.body, receiver).toString('utf8'), 'A new video is out');
  assert.notEqual(text(request.body.subarray(21, 86)), vapid.publicKey, 'RFC 8292 section 3.2');
});

test('Urgency and Topic are sent only when asked for', () => {
  const subscription = { endpoint: ENDPOINT, ...newReceiver().keys };
  const vapid = newVapid();

  const plain = pushRequest(subscription, 'hello', vapid);
  assert.equal('Urgency' in plain.headers, false);
  assert.equal('Topic' in plain.headers, false);
  assert.equal(plain.headers.TTL, '86400');

  const asked = pushRequest(subscription, 'hello', vapid, {
    ttl: 600,
    urgency: 'high',
    topic: 'new-video',
  });
  assert.equal(asked.headers.TTL, '600');
  assert.equal(asked.headers.Urgency, 'high');
  assert.equal(asked.headers.Topic, 'new-video');
  assert.deepEqual(Object.keys(asked.headers).sort(), [
    'Authorization',
    'Content-Encoding',
    'Content-Type',
    'TTL',
    'Topic',
    'Urgency',
  ]);

  assert.equal(pushRequest(subscription, 'hello', vapid, { ttl: 0 }).headers.TTL, '0');
  for (const urgency of ['very-low', 'low', 'normal', 'high'] as const) {
    assert.equal(pushRequest(subscription, 'hello', vapid, { urgency }).headers.Urgency, urgency);
  }
  for (const value of Object.values(asked.headers)) {
    assert.equal(typeof value, 'string');
  }
});

test('an endpoint that is not an https URL is refused', () => {
  const vapid = newVapid();
  const keys = newReceiver().keys;
  for (const endpoint of [
    'http://push.example.net/push/abc',
    'ftp://push.example.net/push/abc',
    'push.example.net/push/abc',
    '/push/abc',
    'not a url',
    '',
    undefined as unknown as string,
  ]) {
    plainError(() => vapidHeader(endpoint, vapid), /endpoint must be an https URL/);
    plainError(
      () => pushRequest({ endpoint, ...keys }, 'hello', vapid),
      /endpoint must be an https URL/,
    );
  }
});

test('subscription keys of the wrong length are refused', () => {
  const { keys } = newReceiver();
  const point = bytes(keys.p256dh);
  const send = (changed: Partial<Receiver['keys']>) => () =>
    encrypt('hello', { ...keys, ...changed });

  plainError(send({ p256dh: text(point.subarray(0, 64)) }), /p256dh must be a 65-byte .* got 64/);
  plainError(send({ p256dh: text(Buffer.concat([point, point])) }), /p256dh must be a 65-byte/);
  plainError(send({ p256dh: text(point.subarray(1, 33)) }), /p256dh must be a 65-byte/);

  const compressedMark = Buffer.from(point);
  compressedMark[0] = 0x03;
  plainError(send({ p256dh: text(compressedMark) }), /p256dh must be a 65-byte .* 0x04/);

  const offTheCurve = Buffer.from(point);
  offTheCurve[64] ^= 0x01;
  plainError(send({ p256dh: text(offTheCurve) }), /p256dh is not a point on the P-256 curve/);

  plainError(send({ auth: text(randomBytes(15)) }), /auth must be 16 bytes, got 15/);
  plainError(send({ auth: text(randomBytes(17)) }), /auth must be 16 bytes, got 17/);
  plainError(send({ auth: text(randomBytes(32)) }), /auth must be 16 bytes, got 32/);

  plainError(send({ p256dh: 'not base64url!' }), /p256dh must be a base64url string/);
  plainError(send({ auth: '' }), /auth must be a base64url string/);
  plainError(send({ auth: undefined as unknown as string }), /auth must be a base64url string/);

  const vapid = newVapid();
  plainError(
    () => pushRequest({ endpoint: ENDPOINT, ...keys, auth: text(randomBytes(8)) }, 'hello', vapid),
    /auth must be 16 bytes, got 8/,
  );
});

test('a message is refused when its body would pass 4096 bytes', () => {
  const receiver = newReceiver();
  const vapid = newVapid();

  // 86 bytes of header, the message, 1 delimiter byte and the 16-byte tag: 3993 is the most.
  const largest = encrypt(Buffer.alloc(3993, 'a'), receiver.keys);
  assert.equal(largest.length, 4096);
  assert.equal(decrypt(largest, receiver).length, 3993);

  plainError(() => encrypt(Buffer.alloc(3994, 'a'), receiver.keys), /3994 bytes.*4096/);
  plainError(() => encrypt('a'.repeat(5000), receiver.keys), /5000 bytes.*4096/);
  plainError(
    () => pushRequest({ endpoint: ENDPOINT, ...receiver.keys }, 'a'.repeat(3994), vapid),
    /3994 bytes.*4096/,
  );

  // The count is of bytes, not of characters: 1997 letters of two bytes each are one too many.
  assert.equal(encrypt('a'.repeat(3993), receiver.keys).length, 4096);
  plainError(() => encrypt('é'.repeat(1997), receiver.keys), /3994 bytes.*4096/);
});

test('a VAPID subject that is not mailto: or https: is refused', () => {
  const keys = generateVapidKeys();
  const subscription = { endpoint: ENDPOINT, ...newReceiver().keys };
  for (const subject of [
    'http://example.com/contact',
    'push@example.com',
    'tel:+61000000000',
    'mailto:',
    'mailto: push@example.com',
    'https:',
    '',
    undefined as unknown as string,
  ]) {
    plainError(
      () => vapidHeader(ENDPOINT, { ...keys, subject }),
      /subject must be a mailto: or https:/,
    );
    plainError(
      () => pushRequest(subscription, 'hello', { ...keys, subject }),
      /subject must be a mailto: or https:/,
    );
  }
  for (const subject of ['mailto:push@example.com', 'https://example.com/contact']) {
    assert.equal(readVapid(vapidHeader(ENDPOINT, { ...keys, subject })).claims.sub, subject);
  }
});

test('VAPID keys that are the wrong length, or not a pair, are refused', () => {
  const vapid = newVapid();
  const other = generateVapidKeys();
  const sign = (changed: Partial<typeof vapid>) => () =>
    vapidHeader(ENDPOINT, { ...vapid, ...changed });

  plainError(
    sign({ publicKey: text(bytes(vapid.publicKey).subarray(0, 64)) }),
    /VAPID public key must be a 65-byte/,
  );
  plainError(
    sign({ publicKey: text(bytes(vapid.publicKey).subarray(1)) }),
    /VAPID public key must be a 65-byte/,
  );
  plainError(
    sign({ privateKey: text(bytes(vapid.privateKey).subarray(0, 31)) }),
    /VAPID private key must be 32 bytes, got 31/,
  );
  plainError(sign({ privateKey: text(Buffer.alloc(32)) }), /not a valid P-256 private key/);
  plainError(sign({ publicKey: 'not base64url!' }), /VAPID public key must be a base64url string/);

  const mixed = plainError(sign({ privateKey: other.privateKey }), /does not belong/);
  assert.equal(mixed.message.includes(other.privateKey), false, 'the message keeps the key out');
  plainError(sign({ publicKey: other.publicKey }), /does not belong/);
});

test('fixed values for a test are checked too', () => {
  const receiver = newReceiver();
  const sender = newReceiver();
  const localKeys = { publicKey: sender.publicKey, privateKey: sender.privateKey };

  plainError(
    () => encrypt('hello', receiver.keys, { salt: randomBytes(12) }),
    /salt must be 16 bytes/,
  );
  plainError(
    () =>
      encrypt('hello', receiver.keys, {
        localKeys: { ...localKeys, publicKey: receiver.publicKey },
      }),
    /local public key does not belong/,
  );
  plainError(
    () =>
      encrypt('hello', receiver.keys, { localKeys: { ...localKeys, privateKey: randomBytes(31) } }),
    /local private key must be 32 bytes/,
  );
});

test('a TTL, urgency or topic that a push service would refuse is refused here', () => {
  const subscription = { endpoint: ENDPOINT, ...newReceiver().keys };
  const vapid = newVapid();
  const send = (options: object) => () => pushRequest(subscription, 'hello', vapid, options);

  for (const ttl of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '60']) {
    plainError(send({ ttl }), /ttl must be a whole number/);
  }
  plainError(send({ urgency: 'urgent' }), /urgency must be one of/);
  for (const topic of ['', 'a'.repeat(33), 'new video', 'x\r\nTTL: 0']) {
    plainError(send({ topic }), /topic must be 1 to 32 characters/);
  }
  assert.equal(send({ topic: 'a'.repeat(32) })().headers.Topic, 'a'.repeat(32));
});

test('the module only builds the request: no sending, no logging, no environment', (t) => {
  const fetched = t.mock.method(globalThis, 'fetch', () => {
    throw new Error('a request was sent');
  });
  const logged = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
    t.mock.method(console, level, () => {}),
  );

  pushRequest({ endpoint: ENDPOINT, ...newReceiver().keys }, 'hello', newVapid());
  plainError(() => vapidHeader('http://push.example.net/', newVapid()), /https/);

  assert.equal(fetched.mock.callCount(), 0);
  for (const level of logged) assert.equal(level.mock.callCount(), 0);

  // The source says the same: node:crypto is its only import, and comments aside it never
  // names the console, the process or a way to reach the network.
  const source = fs.readFileSync(
    path.join(__dirname, '..', 'functions', 'newsletter', 'webpush.mjs'),
    'utf8',
  );
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const imports = [...code.matchAll(/\bfrom\s+'([^']+)'/g)].map((match) => match[1]);
  assert.deepEqual(imports, ['node:crypto']);
  assert.doesNotMatch(code, /\b(console|process|globalThis|fetch|require)\b|\bimport\s*\(/);
});
