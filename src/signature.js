'use strict';

const crypto = require('node:crypto');

const HEADER_SIGNATURE = 'x-signature';
const HEADER_TIMESTAMP = 'x-timestamp';

/**
 * Menghasilkan hex HMAC-SHA256.
 * Jika timestamp diisi, pesan yang di-sign adalah "<timestamp>.<rawBody>".
 * Jika kosong, pesan yang di-sign adalah "<rawBody>".
 */
function computeSignature(secret, rawBody, timestamp = '') {
  const hmac = crypto.createHmac('sha256', secret);
  if (timestamp) {
    hmac.update(`${timestamp}.`);
  }
  hmac.update(rawBody);
  return hmac.digest('hex');
}

/**
 * Membuat preHandler hook Fastify untuk verifikasi X-Signature.
 */
function createSignatureHook({
  secret,
  requireTimestamp = false,
  maxSkewSeconds = 300,
  nowFn = () => Date.now(),
}) {
  return async function verifySignature(request, reply) {
    const rawSigHeader = request.headers[HEADER_SIGNATURE];
    const sigHeader = typeof rawSigHeader === 'string' ? rawSigHeader.trim() : '';
    if (!sigHeader) {
      return reply.code(401).send({ error: 'missing X-Signature header' });
    }

    const sigHex = sigHeader.toLowerCase().startsWith('sha256=')
      ? sigHeader.slice(7).toLowerCase()
      : sigHeader.toLowerCase();

    if (!/^[0-9a-f]{64}$/.test(sigHex)) {
      return reply.code(401).send({ error: 'invalid X-Signature format' });
    }

    const rawTsHeader = request.headers[HEADER_TIMESTAMP];
    const tsHeader = typeof rawTsHeader === 'string' ? rawTsHeader.trim() : '';

    if (requireTimestamp && !tsHeader) {
      return reply.code(401).send({ error: 'missing X-Timestamp header' });
    }

    if (tsHeader) {
      if (!/^\d+$/.test(tsHeader)) {
        return reply.code(401).send({ error: 'invalid X-Timestamp header' });
      }
      const tsSec = Number.parseInt(tsHeader, 10);
      const nowSec = Math.floor(nowFn() / 1000);
      if (Math.abs(nowSec - tsSec) > maxSkewSeconds) {
        return reply.code(401).send({ error: 'X-Timestamp expired' });
      }
    }

    const rawBody = Buffer.isBuffer(request.rawBody)
      ? request.rawBody
      : Buffer.from(request.rawBody || '');

    const expectedHex = computeSignature(secret, rawBody, tsHeader);
    const providedBuf = Buffer.from(sigHex, 'hex');
    const expectedBuf = Buffer.from(expectedHex, 'hex');

    if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
      return reply.code(401).send({ error: 'invalid X-Signature' });
    }
  };
}

module.exports = {
  HEADER_SIGNATURE,
  HEADER_TIMESTAMP,
  computeSignature,
  createSignatureHook,
};
