-- =============================================================
--  Autoria IA — Schema PostgreSQL
--  Rodar uma vez: psql -U autoria -d autoria_ia -f schema.sql
-- =============================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ---------------------------------------------------------------
--  USERS
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  email         VARCHAR(255) UNIQUE NOT NULL,
  name          VARCHAR(255) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  created_at    TIMESTAMPTZ DEFAULT NOW(),
  updated_at    TIMESTAMPTZ DEFAULT NOW()
);

-- ---------------------------------------------------------------
--  REFRESH TOKENS  (1 linha por sessão ativa)
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS refresh_tokens (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  VARCHAR(255) NOT NULL,        -- SHA-256 do token raw
  expires_at  TIMESTAMPTZ  NOT NULL,
  created_at  TIMESTAMPTZ  DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_rt_user ON refresh_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_rt_hash ON refresh_tokens(token_hash);

-- ---------------------------------------------------------------
--  DOCUMENTS
--  O campo `state` armazena o JSON completo do editor
--  (flow[], pages[], etc.) — exato mesmo formato do frontend.
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS documents (
  id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      VARCHAR(500) NOT NULL DEFAULT 'Sem título',
  state      JSONB        NOT NULL DEFAULT '{"flow":[],"pages":[{"template":"miolo","anchors":[],"floats":[]}]}',
  is_deleted BOOLEAN      DEFAULT FALSE,
  created_at TIMESTAMPTZ  DEFAULT NOW(),
  updated_at TIMESTAMPTZ  DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_docs_user    ON documents(user_id) WHERE NOT is_deleted;
CREATE INDEX IF NOT EXISTS idx_docs_updated ON documents(updated_at DESC);

-- ---------------------------------------------------------------
--  ASSETS  (imagens enviadas para o S3)
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS assets (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  document_id UUID        REFERENCES documents(id) ON DELETE SET NULL,
  filename    VARCHAR(500) NOT NULL,
  s3_key      VARCHAR(1000) NOT NULL,
  size_bytes  INTEGER,
  mime_type   VARCHAR(100),
  created_at  TIMESTAMPTZ  DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_assets_user ON assets(user_id);
CREATE INDEX IF NOT EXISTS idx_assets_doc  ON assets(document_id);

-- ---------------------------------------------------------------
--  Trigger: atualiza updated_at automaticamente
-- ---------------------------------------------------------------
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ---------------------------------------------------------------
--  PROJECTS
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS projects (
  id           UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name         VARCHAR(500) NOT NULL,
  disciplines  TEXT[]       NOT NULL DEFAULT '{}',
  school_years TEXT[]       NOT NULL DEFAULT '{}',
  page_format  JSONB        NOT NULL DEFAULT '{"width":20.5,"height":27.5,"label":"20,5 × 27,5 cm","margins":{"top":3,"bottom":3,"left":2,"right":2}}',
  chapters     JSONB        NOT NULL DEFAULT '{"min_pages":8,"max_pages":16}',
  boxes        JSONB        NOT NULL DEFAULT '[]',
  styles       JSONB        NOT NULL DEFAULT '{}',
  pages        JSONB        NOT NULL DEFAULT '[]',
  is_deleted   BOOLEAN      DEFAULT FALSE,
  created_at   TIMESTAMPTZ  DEFAULT NOW(),
  updated_at   TIMESTAMPTZ  DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_projects_user ON projects(user_id) WHERE NOT is_deleted;

-- ---------------------------------------------------------------
--  CALENDAR EVENTS
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS calendar_events (
  id           UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by   UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title        VARCHAR(500) NOT NULL,
  description  TEXT,
  event_type   VARCHAR(50)  NOT NULL DEFAULT 'other',  -- 'meeting' | 'deadline' | 'other'
  starts_at    TIMESTAMPTZ  NOT NULL,
  ends_at      TIMESTAMPTZ,
  is_all_day   BOOLEAN      DEFAULT TRUE,
  color        VARCHAR(20)  DEFAULT '#3a7bc8',
  project_id   UUID         REFERENCES projects(id) ON DELETE SET NULL,
  target_all   BOOLEAN      DEFAULT FALSE,             -- visible to all authors of creator's projects
  target_users UUID[]       NOT NULL DEFAULT '{}',     -- specific user UUIDs
  meet_link    VARCHAR(1000),
  address      TEXT,
  is_deleted   BOOLEAN      DEFAULT FALSE,
  created_at   TIMESTAMPTZ  DEFAULT NOW(),
  updated_at   TIMESTAMPTZ  DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_cal_created_by ON calendar_events(created_by) WHERE NOT is_deleted;
CREATE INDEX IF NOT EXISTS idx_cal_starts_at  ON calendar_events(starts_at)  WHERE NOT is_deleted;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_users_updated_at') THEN
    CREATE TRIGGER trg_users_updated_at
      BEFORE UPDATE ON users
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_docs_updated_at') THEN
    CREATE TRIGGER trg_docs_updated_at
      BEFORE UPDATE ON documents
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_projects_updated_at') THEN
    CREATE TRIGGER trg_projects_updated_at
      BEFORE UPDATE ON projects
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_cal_updated_at') THEN
    CREATE TRIGGER trg_cal_updated_at
      BEFORE UPDATE ON calendar_events
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
  END IF;
END $$;
