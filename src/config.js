'use strict';

const fs = require('node:fs');
const path = require('node:path');

function loadDotEnv(filePath) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('export ')) line = line.slice(7).trim();
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;

    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      val.length >= 2 &&
      ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'")))
    ) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

function getInt(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}

function getBool(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  return raw.trim().toLowerCase() === 'true' || raw.trim() === '1';
}

function loadConfig(envFile = path.resolve(process.cwd(), '.env')) {
  loadDotEnv(envFile);

  const databaseUrl = (process.env.DATABASE_URL || '').trim();
  const signatureSecret = process.env.SIGNATURE_SECRET || '';

  if (!databaseUrl) {
    throw new Error('DATABASE_URL wajib diisi');
  }
  if (!signatureSecret) {
    throw new Error('SIGNATURE_SECRET wajib diisi');
  }

  const queueSize = Math.max(1, getInt('QUEUE_SIZE', 5000));
  const batchSize = Math.min(queueSize, Math.max(1, getInt('BATCH_SIZE', 200)));

  return {
    host: (process.env.HOST || '127.0.0.1').trim(),
    port: getInt('PORT', 3000),
    enableHttpLog: getBool('ENABLE_HTTP_LOG', false),

    databaseUrl,
    dbSsl: getBool('DB_SSL', false),
    dbMaxConns: Math.max(1, getInt('DB_MAX_CONNS', 5)),

    signatureSecret,
    signatureRequireTimestamp: getBool('SIGNATURE_REQUIRE_TIMESTAMP', false),
    signatureMaxSkewSeconds: Math.max(10, getInt('SIGNATURE_MAX_SKEW_SECONDS', 300)),

    queueSize,
    batchSize,
    flushIntervalMs: Math.max(50, getInt('FLUSH_INTERVAL_MS', 500)),
    flushTimeoutMs: Math.max(1000, getInt('FLUSH_TIMEOUT_MS', 5000)),
    maxRetries: Math.max(0, getInt('MAX_RETRIES', 3)),

    maxBodyBytes: Math.max(1024, getInt('MAX_BODY_BYTES', 2 * 1024 * 1024)),
  };
}

module.exports = { loadConfig, loadDotEnv };
