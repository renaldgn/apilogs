# APILogs (Node.js + Fastify + PostgreSQL)

API insert logs ringan dan cepat menggunakan **Node.js + Fastify** dan **PostgreSQL (`pg` + bulk `UNNEST`)** dengan **async in-memory batching**, **graceful shutdown**, serta verifikasi keamanan **HMAC-SHA256 `X-Signature`**.

Dirancang agar irit RAM & CPU, mudah dijalankan di lokal maupun di **cPanel / shared hosting (Setup Node.js App)**.

---

## Fitur Utama
- **Super cepat (`202 Accepted`):** Request masuk antrean memori lalu di-flush secara batch memakai 1x query PostgreSQL `UNNEST` (hanya 9 parameter berapapun jumlah barisnya, beban DB sangat kecil).
- **Verifikasi `X-Signature` sebelum `JSON.parse`:** Request tanpa signature atau signature salah langsung ditolak (`401`) di raw bytes tanpa menghabiskan CPU untuk parsing JSON.
- **Support Single & Batch Request:** Endpoint `POST /logs` menerima 1 objek JSON `{...}` maupun array `[{...}, {...}]`.
- **Field utama:**
  - `name_app` *(wajib)* — nama aplikasi pengirim.
  - `body` *(opsional, JSONB)* — payload request.
  - `response` *(opsional, JSONB)* — payload response.
  - `exception` *(opsional, TEXT)* — error/stacktrace; menerima **string biasa** maupun **object JSON** (otomatis set `level = ERROR` jika `level` tidak dikirim).
  - Opsional tambahan: `level`, `endpoint`, `status_code`, `client_ip`, `created_at`.
- **Ramah Shared Hosting:** Menggunakan CommonJS (`server.js` kompatibel langsung dengan cPanel Phusion Passenger / LiteSpeed `lsnode`), pool koneksi kecil (`DB_MAX_CONNS=5`), dan HTTP request logging dimatikan secara default.

---

## 1. Setup Database PostgreSQL

Jalankan migrasi [migrations/001_create_api_logs.sql](migrations/001_create_api_logs.sql) di PostgreSQL kamu:

```bash
psql "postgres://USER:PASSWORD@HOST:5432/DBNAME" -f migrations/001_create_api_logs.sql
```

---

## 2. Konfigurasi `.env`

Salin `.env.example` menjadi `.env`, lalu sesuaikan:

```bash
cp .env.example .env
```

Minimal isi:
```env
PORT=3000
HOST=127.0.0.1
DATABASE_URL=postgres://USER:PASSWORD@127.0.0.1:5432/DBNAME
DB_MAX_CONNS=5
SIGNATURE_SECRET=ganti-dengan-secret-random-minimal-32-karakter
```

---

## 3. Install & Jalankan

### Di Lokal
```bash
npm install
npm test
npm start
```

### Deploy di Shared Hosting (cPanel — *Setup Node.js App*)
1. Upload seluruh folder project ini (kecuali `node_modules/`).
2. Buat file `.env` di root folder aplikasi.
3. Di menu **Setup Node.js App**:
   - **Node.js version:** pilih **20.x** atau **22.x** (atau 18.x).
   - **Application root:** folder project kamu.
   - **Application startup file:** `server.js`
4. Klik **Run NPM Install**, lalu **Start / Restart App**.

---

## 4. Cara Mengirim Log & Menghitung `X-Signature`

### Aturan `X-Signature`
- **Default (`SIGNATURE_REQUIRE_TIMESTAMP=false`):**
  ```
  X-Signature = hex(HMAC_SHA256(SIGNATURE_SECRET, raw_json_body))
  ```
  *(Mendukung format `<hex>` maupun `sha256=<hex>`.)*
- **Dengan Replay Protection (`SIGNATURE_REQUIRE_TIMESTAMP=true`, atau jika header `X-Timestamp` ikut dikirim):**
  ```
  X-Timestamp = Unix timestamp dalam detik, contoh: 1735430000
  X-Signature = hex(HMAC_SHA256(SIGNATURE_SECRET, "<X-Timestamp>.<raw_json_body>"))
  ```

### Contoh Payload (`POST /logs`)
Single object:
```json
{
  "name_app": "payment-service",
  "endpoint": "POST /api/v1/charge",
  "status_code": 500,
  "body": { "order_id": "INV-001", "amount": 150000 },
  "response": { "status": "failed", "message": "gateway timeout" },
  "exception": "ConnectTimeoutException: upstream timed out"
}
```

Batch array:
```json
[
  {
    "name_app": "order-service",
    "body": { "order_id": "INV-001" },
    "response": { "ok": true }
  },
  {
    "name_app": "order-service",
    "body": { "order_id": "INV-002" },
    "response": { "ok": false },
    "exception": { "code": "ERR_STOCK", "detail": "Stok habis" }
  }
]
```

### Contoh Client: PHP / Laravel
```php
<?php
$secret = 'ganti-dengan-secret-random-minimal-32-karakter';
$payload = json_encode([
    'name_app'    => 'my-laravel-app',
    'endpoint'    => 'POST /api/checkout',
    'status_code' => 500,
    'body'        => ['order_id' => 123],
    'response'    => ['error' => 'failed'],
    'exception'   => 'RuntimeException: Something went wrong',
]);

$signature = hash_hmac('sha256', $payload, $secret);

$ch = curl_init('https://logs.domainkamu.com/logs');
curl_setopt_array($ch, [
    CURLOPT_POST           => true,
    CURLOPT_POSTFIELDS     => $payload,
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_TIMEOUT_MS     => 1000,
    CURLOPT_HTTPHEADER     => [
        'Content-Type: application/json',
        'X-Signature: ' . $signature,
    ],
]);
$res = curl_exec($ch);
curl_close($ch);
```

### Contoh Client: Node.js / Fetch
```js
const crypto = require('node:crypto');

const secret = 'ganti-dengan-secret-random-minimal-32-karakter';
const rawBody = JSON.stringify({
  name_app: 'node-api',
  body: { user_id: 42 },
  response: { ok: true },
  exception: null,
});

const signature = crypto
  .createHmac('sha256', secret)
  .update(rawBody)
  .digest('hex');

await fetch('https://logs.domainkamu.com/logs', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'X-Signature': signature,
  },
  body: rawBody,
});
```

### Healthcheck (`GET /health`)
```bash
curl http://127.0.0.1:3000/health
```
