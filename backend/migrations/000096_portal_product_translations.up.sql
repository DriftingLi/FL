CREATE TABLE portal_product_translations (
    code varchar(64) PRIMARY KEY REFERENCES portal_products(code) ON DELETE CASCADE,
    status text NOT NULL,
    reason text NOT NULL DEFAULT '',
    attempts integer NOT NULL DEFAULT 0,
    ready_at timestamptz NOT NULL,
    lease text NOT NULL DEFAULT ''
);

CREATE INDEX portal_product_translations_ready_idx ON portal_product_translations (ready_at, code)
    WHERE status IN ('queued', 'running');
