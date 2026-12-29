-- Tabel utama untuk menyimpan API logs
-- Didesain ringan untuk high-throughput insert dengan PostgreSQL COPY FROM

CREATE TABLE IF NOT EXISTS api_logs (
    id          BIGSERIAL    PRIMARY KEY,
    name_app    VARCHAR(100) NOT NULL,
    level       VARCHAR(16)  NOT NULL DEFAULT 'INFO',
    endpoint    VARCHAR(255),
    status_code SMALLINT,
    body        JSONB,
    response    JSONB,
    exception   TEXT,
    client_ip   VARCHAR(45),
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- BRIN index sangat kecil (~puluhan KB) dan nyaris nol overhead saat insert,
-- cocok karena log selalu bertambah urut waktu.
CREATE INDEX IF NOT EXISTS idx_api_logs_created_at_brin
    ON api_logs USING BRIN (created_at);

-- Partial index khusus log yang punya exception/error saja,
-- agar query debugging error cepat tanpa memperlambat insert log normal.
CREATE INDEX IF NOT EXISTS idx_api_logs_errors
    ON api_logs (name_app, created_at DESC)
    WHERE exception IS NOT NULL;

-- Opsional: aktifkan hanya jika sering filter per name_app pada semua log (termasuk non-error)
-- CREATE INDEX IF NOT EXISTS idx_api_logs_name_app_created
--     ON api_logs (name_app, created_at DESC);
