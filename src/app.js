'use strict';

const Fastify = require('fastify');
const { createSignatureHook } = require('./signature');
const { normalizeEntry } = require('./validator');

function extractClientIp(request) {
  const xff = request.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim() !== '') {
    return xff.split(',')[0].trim();
  }
  const xri = request.headers['x-real-ip'];
  if (typeof xri === 'string' && xri.trim() !== '') {
    return xri.trim();
  }
  return request.ip || '';
}

function buildApp({ config, batcher, writer, nowFn }) {
  const app = Fastify({
    logger: config.enableHttpLog,
    bodyLimit: config.maxBodyBytes,
    trustProxy: true,
  });

  // Simpan raw Buffer tanpa langsung JSON.parse agar:
  // 1) Verifikasi X-Signature berjalan di raw bytes persis seperti kiriman client
  // 2) Request invalid/tanpa signature langsung ditolak (401) tanpa buang CPU parse JSON
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (request, body, done) => {
    request.rawBody = body;
    done(null, body);
  });

  // Healthcheck endpoint (tanpa signature)
  app.get('/health', async (_request, reply) => {
    let dbOk = true;
    try {
      await writer.ping();
    } catch {
      dbOk = false;
    }

    return reply.code(dbOk ? 200 : 503).send({
      status: dbOk ? 'ok' : 'error',
      db: dbOk ? 'ok' : 'error',
      batcher: batcher.getStats(),
    });
  });

  const verifySignature = createSignatureHook({
    secret: config.signatureSecret,
    requireTimestamp: config.signatureRequireTimestamp,
    maxSkewSeconds: config.signatureMaxSkewSeconds,
    nowFn,
  });

  // Endpoint utama insert log (support 1 object JSON maupun array batch)
  app.post('/logs', { preHandler: verifySignature }, async (request, reply) => {
    const rawBuf = Buffer.isBuffer(request.rawBody) ? request.rawBody : Buffer.alloc(0);
    if (rawBuf.length === 0) {
      return reply.code(400).send({ error: 'empty request body' });
    }

    let parsed;
    try {
      parsed = JSON.parse(rawBuf.toString('utf8'));
    } catch {
      return reply.code(400).send({ error: 'invalid JSON body' });
    }

    let rawList;
    if (Array.isArray(parsed)) {
      if (parsed.length === 0) {
        return reply.code(400).send({ error: 'empty log array' });
      }
      rawList = parsed;
    } else if (parsed && typeof parsed === 'object') {
      rawList = [parsed];
    } else {
      return reply.code(400).send({ error: 'body must be a JSON object or array' });
    }

    const fallbackIp = extractClientIp(request);
    const nowDate = new Date();
    const entries = new Array(rawList.length);

    for (let i = 0; i < rawList.length; i++) {
      try {
        entries[i] = normalizeEntry(rawList[i], fallbackIp, nowDate);
      } catch (err) {
        return reply.code(400).send({ error: err.message, index: i });
      }
    }

    try {
      const accepted = batcher.enqueueMany(entries);
      return reply.code(202).send({ status: 'accepted', accepted });
    } catch (err) {
      if (err.code === 'QUEUE_FULL') {
        reply.header('Retry-After', '1');
        return reply.code(503).send({
          error: 'log queue full, please retry',
          accepted: err.accepted || 0,
        });
      }
      return reply.code(503).send({ error: 'server is shutting down' });
    }
  });

  return app;
}

module.exports = { buildApp };
