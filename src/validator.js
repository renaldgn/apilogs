'use strict';

function stripNullBytes(str) {
  return str.replace(/\u0000/g, '');
}

function truncate(str, max) {
  if (str.length <= max) return str;
  return Array.from(str).slice(0, max).join('');
}

function normalizeJsonb(val) {
  if (val === undefined || val === null) return null;
  const serialized = JSON.stringify(val);
  if (serialized === undefined) return null;
  // PostgreSQL JSONB menolak escape \u0000
  return serialized.replace(/\\u0000/g, '');
}

function normalizeException(val) {
  if (val === undefined || val === null) return null;
  if (typeof val === 'string') {
    const cleaned = stripNullBytes(val);
    return cleaned.trim() === '' ? null : cleaned;
  }
  const serialized = JSON.stringify(val);
  if (!serialized || serialized === 'null') return null;
  return stripNullBytes(serialized);
}

function normalizeEntry(raw, fallbackIp, nowDate) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('setiap item log harus berupa objek JSON');
  }

  const nameAppRaw = typeof raw.name_app === 'string' ? raw.name_app.trim() : '';
  if (!nameAppRaw) {
    throw new Error("field 'name_app' wajib diisi");
  }
  const nameApp = truncate(stripNullBytes(nameAppRaw), 100);

  const exception = normalizeException(raw.exception);

  let level = typeof raw.level === 'string' ? raw.level.trim().toUpperCase() : '';
  if (!level) {
    level = exception !== null ? 'ERROR' : 'INFO';
  }
  level = truncate(stripNullBytes(level), 16);

  let endpoint = null;
  if (typeof raw.endpoint === 'string') {
    const ep = stripNullBytes(raw.endpoint).trim();
    if (ep) endpoint = truncate(ep, 255);
  }

  let statusCode = null;
  if (raw.status_code !== undefined && raw.status_code !== null && raw.status_code !== '') {
    const code = Number(raw.status_code);
    if (!Number.isInteger(code) || code < -32768 || code > 32767) {
      throw new Error("field 'status_code' harus berupa integer yang valid");
    }
    statusCode = code;
  }

  let clientIp = typeof raw.client_ip === 'string' ? raw.client_ip.trim() : '';
  if (!clientIp && fallbackIp) clientIp = fallbackIp.trim();
  clientIp = clientIp ? truncate(stripNullBytes(clientIp), 45) : null;

  let createdAt = nowDate;
  if (raw.created_at) {
    const parsed = new Date(raw.created_at);
    if (!Number.isNaN(parsed.getTime())) {
      createdAt = parsed;
    }
  }

  return {
    name_app: nameApp,
    level,
    endpoint,
    status_code: statusCode,
    body: normalizeJsonb(raw.body),
    response: normalizeJsonb(raw.response),
    exception,
    client_ip: clientIp,
    created_at: createdAt,
  };
}

module.exports = { normalizeEntry };
