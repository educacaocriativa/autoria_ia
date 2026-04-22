-- Library exports table
CREATE TABLE IF NOT EXISTS library_exports (
  id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  document_id    UUID        REFERENCES documents(id) ON DELETE SET NULL,
  filename       TEXT        NOT NULL,
  s3_key         TEXT        NOT NULL,
  file_size_bytes BIGINT,
  school_stage   TEXT,
  school_year    TEXT,
  discipline     TEXT,
  chapter        TEXT,
  version        INT         NOT NULL DEFAULT 1,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS library_exports_user_created ON library_exports (user_id, created_at DESC);
