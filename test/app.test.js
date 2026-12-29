'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { buildApp } = require('../src/app');
const { LogBatcher } = require('../src/batcher');
const { computeSignature } = require('../src/signature');

class FakeWriter {
  constructor() {
    this.rows = [];
    this.batches = 0;
  }
  async ping() {}
  async insertBatch(entries) {
    this.batches += 1;
    this.rows.push(...entries);
    return entries.length;
  }
  async close() {}
}

function makeTestContext(overrides = {}) {
  const writer = new FakeWriter();
  const batcher = new LogBatcher(writer, {
    queueSize: 100,
    batchSize: 10,
    flushIntervalMs: 30,
    maxRetries: 1,
  });
  const config = {
    enableHttpLog: false,
    maxBodyBytes: 2 * 1024 * 1024,
    signatureSecret: 'test-secret-key-32-chars-minimum!!',
    signatureRequireTimestamp: false,
    signatureMaxSkewSeconds: 300,
    ...overrides,
  };
  const app = buildApp({ config, batcher, writer, nowFn: overrides.nowFn });
  return { app, batcher, writer, config };
}

test('POST /logs menolak request tanpa X-Signature atau signature salah (401)', async () => {
  const { app, batcher, config } = makeTestContext();
  const payload = JSON.stringify({ name_app: 'billing', body: { id: 1 } });

  const resMissing = await app.inject({
    method: 'POST',
    url: '/logs',
    headers: { 'content-type': 'application/json' },
    payload,
  });
  assert.equal(resMissing.statusCode, 401);

  const resWrong = await app.inject({
    method: 'POST',
    url: '/logs',
    headers: {
      'content-type': 'application/json',
      'x-signature': computeSignature('wrong-secret', Buffer.from(payload)),
    },
    payload,
  });
  assert.equal(resWrong.statusCode, 401);

  await app.close();
  await batcher.stop();
});

test('POST /logs menerima single & batch log dengan X-Signature valid lalu flush ke writer', async () => {
  const { app, batcher, writer, config } = makeTestContext();

  // 1. Single log dengan exception string -> otomatis level ERROR
  const singlePayload = JSON.stringify({
    name_app: 'payment-svc',
    endpoint: 'POST /charge',
    status_code: 500,
    body: { order_id: 'INV-1', amount: 50000 },
    response: { ok: false },
    exception: 'TimeoutError: upstream closed',
  });

  const res1 = await app.inject({
    method: 'POST',
    url: '/logs',
    headers: {
      'content-type': 'application/json',
      'x-signature': computeSignature(config.signatureSecret, Buffer.from(singlePayload)),
    },
    payload: singlePayload,
  });
  assert.equal(res1.statusCode, 202);
  assert.deepEqual(res1.json(), { status: 'accepted', accepted: 1 });

  // 2. Batch array dengan prefix sha256=
  const batchPayload = JSON.stringify([
    {
      name_app: 'order-svc',
      body: { id: 1 },
      response: { status: 'ok' },
    },
    {
      name_app: 'order-svc',
      body: { id: 2 },
      response: { status: 'fail' },
      exception: { code: 'E500', msg: 'boom' },
    },
  ]);

  const res2 = await app.inject({
    method: 'POST',
    url: '/logs',
    headers: {
      'content-type': 'application/json',
      'x-signature': 'sha256=' + computeSignature(config.signatureSecret, Buffer.from(batchPayload)),
    },
    payload: batchPayload,
  });
  assert.equal(res2.statusCode, 202);
  assert.deepEqual(res2.json(), { status: 'accepted', accepted: 2 });

  // 3. Invalid payload (tanpa name_app) -> 400
  const badPayload = JSON.stringify({ body: { x: 1 } });
  const resBad = await app.inject({
    method: 'POST',
    url: '/logs',
    headers: {
      'content-type': 'application/json',
      'x-signature': computeSignature(config.signatureSecret, Buffer.from(badPayload)),
    },
    payload: badPayload,
  });
  assert.equal(resBad.statusCode, 400);

  await app.close();
  await batcher.stop();

  assert.equal(writer.rows.length, 3);
  assert.equal(writer.rows[0].name_app, 'payment-svc');
  assert.equal(writer.rows[0].level, 'ERROR');
  assert.equal(writer.rows[0].exception, 'TimeoutError: upstream closed');
  assert.equal(writer.rows[0].body, '{"order_id":"INV-1","amount":50000}');

  assert.equal(writer.rows[1].level, 'INFO');
  assert.equal(writer.rows[1].exception, null);

  assert.equal(writer.rows[2].level, 'ERROR');
  assert.equal(writer.rows[2].exception, '{"code":"E500","msg":"boom"}');
});

test('POST /logs dengan SIGNATURE_REQUIRE_TIMESTAMP=true memvalidasi X-Timestamp', async () => {
  const fixedMs = 1700000000 * 1000;
  const { app, batcher, config } = makeTestContext({
    signatureRequireTimestamp: true,
    signatureMaxSkewSeconds: 60,
    nowFn: () => fixedMs,
  });

  const payload = JSON.stringify({ name_app: 'auth-svc', body: { ok: true } });

  // Valid timestamp
  const tsValid = String(Math.floor(fixedMs / 1000));
  const resOk = await app.inject({
    method: 'POST',
    url: '/logs',
    headers: {
      'content-type': 'application/json',
      'x-timestamp': tsValid,
      'x-signature': computeSignature(config.signatureSecret, Buffer.from(payload), tsValid),
    },
    payload,
  });
  assert.equal(resOk.statusCode, 202);

  // Expired timestamp
  const tsExpired = String(Math.floor(fixedMs / 1000) - 600);
  const resExpired = await app.inject({
    method: 'POST',
    url: '/logs',
    headers: {
      'content-type': 'application/json',
      'x-timestamp': tsExpired,
      'x-signature': computeSignature(config.signatureSecret, Buffer.from(payload), tsExpired),
    },
    payload,
  });
  assert.equal(resExpired.statusCode, 401);

  await app.close();
  await batcher.stop();
});

test('GET /health mengembalikan status ok dan statistik batcher', async () => {
  const { app, batcher } = makeTestContext();

  const res = await app.inject({ method: 'GET', url: '/health' });
  assert.equal(res.statusCode, 200);
  const body = res.json();
  assert.equal(body.status, 'ok');
  assert.equal(body.db, 'ok');
  assert.equal(typeof body.batcher.queue_cap, 'number');

  await app.close();
  await batcher.stop();
});
