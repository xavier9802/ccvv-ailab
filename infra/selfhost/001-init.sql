-- Executed only when the PostgreSQL volume is initially empty.
CREATE TABLE IF NOT EXISTS np_catalog (
 id smallint PRIMARY KEY CHECK (id=1),
 catalog jsonb NOT NULL CHECK (jsonb_typeof(catalog)='object'),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS np_catalog_audit (
 id text PRIMARY KEY, created_at timestamptz NOT NULL, event jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS np_catalog_audit_recent ON np_catalog_audit (created_at DESC,id DESC);
INSERT INTO np_catalog (id,catalog) VALUES (1,'{"schemaVersion":1,"apps":[],"users":[],"attempts":{},"jobs":[],"createdAt":null}'::jsonb) ON CONFLICT DO NOTHING;
