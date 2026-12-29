'use strict';

const { loadConfig } = require('./src/config');
const { PostgresStore } = require('./src/postgres');
const { LogBatcher } = require('./src/batcher');
const { buildApp } = require('./src/app');

async function start() {
  const config = loadConfig();

  const pgStore = new PostgresStore({
    databaseUrl: config.databaseUrl,
    ssl: config.dbSsl,
    maxConns: config.dbMaxConns,
  });

  await pgStore.init();

  const batcher = new LogBatcher(pgStore, {
    queueSize: config.queueSize,
    batchSize: config.batchSize,
    flushIntervalMs: config.flushIntervalMs,
    flushTimeoutMs: config.flushTimeoutMs,
    maxRetries: config.maxRetries,
  });

  const app = buildApp({
    config,
    batcher,
    writer: pgStore,
  });

  let shuttingDown = false;
  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[server] menerima ${signal}, menguras sisa log ke PostgreSQL...`);
    try {
      await app.close();
      await batcher.stop();
      await pgStore.close();
      console.log('[server] berhenti dengan aman', batcher.getStats());
      process.exit(0);
    } catch (err) {
      console.error('[server] error saat shutdown:', err);
      process.exit(1);
    }
  }

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  await app.listen({ port: config.port, host: config.host });
  console.log(
    `[server] APILogs (Fastify) berjalan di http://${config.host}:${config.port} ` +
      `(db_max_conns=${config.dbMaxConns}, batch_size=${config.batchSize}, flush=${config.flushIntervalMs}ms)`
  );
}

start().catch((err) => {
  console.error('[server] gagal start:', err.message);
  process.exit(1);
});
