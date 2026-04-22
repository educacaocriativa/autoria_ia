-- Migration: adiciona tabela projects (rodar se o banco já existe)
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
  is_deleted   BOOLEAN      DEFAULT FALSE,
  created_at   TIMESTAMPTZ  DEFAULT NOW(),
  updated_at   TIMESTAMPTZ  DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_projects_user ON projects(user_id) WHERE NOT is_deleted;

CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
$$ LANGUAGE plpgsql;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_projects_updated_at') THEN
    CREATE TRIGGER trg_projects_updated_at
      BEFORE UPDATE ON projects
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
  END IF;
END $$;
