'use strict';

const { Pool } = require('pg');

const BULK_INSERT_SQL = `
  INSERT INTO api_logs (
    name_app, level, endpoint, status_code, body, response, exception, client_ip, created_at
  )
  SELECT * FROM UNNEST(
    $1::varchar[],
    $2::varchar[],
    $3::varchar[],
    $4::smallint[],
    $5::jsonb[],
    $6::jsonb[],
    $7::text[],
    $8::varchar[],
    $9::timestamptz[]
  )
`;

class PostgresStore {
  constructor({ databaseUrl, ssl = false, maxConns = 5 }) {
    this.pool = new Pool({
      connectionString: databaseUrl,
      max: maxConns,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
      ssl: ssl ? { rejectUnauthorized: false } : undefined,
    });
  }

  async init() {
    await this.ping();
  }

  async ping() {
    await this.pool.query('SELECT 1');
  }

  async insertBatch(entries, timeoutMs = 5000) {
    if (!entries || entries.length === 0) return 0;

    const len = entries.length;
    const nameApps = new Array(len);
    const levels = new Array(len);
    const endpoints = new Array(len);
    const statusCodes = new Array(len);
    const bodies = new Array(len);
    const responses = new Array(len);
    const exceptions = new Array(len);
    const clientIps = new Array(len);
    const createdAts = new Array(len);

    for (let i = 0; i < len; i++) {
      const e = entries[i];
      nameApps[i] = e.name_app;
      levels[i] = e.level;
      endpoints[i] = e.endpoint;
      statusCodes[i] = e.status_code;
      bodies[i] = e.body;
      responses[i] = e.response;
      exceptions[i] = e.exception;
      clientIps[i] = e.client_ip;
      createdAts[i] = e.created_at;
    }

    const res = await this.pool.query({
      text: BULK_INSERT_SQL,
      values: [
        nameApps,
        levels,
        endpoints,
        statusCodes,
        bodies,
        responses,
        exceptions,
        clientIps,
        createdAts,
      ],
      query_timeout: timeoutMs,
    });

    return res.rowCount || len;
  }

  async close() {
    await this.pool.end();
  }
}

module.exports = { PostgresStore, BULK_INSERT_SQL };
