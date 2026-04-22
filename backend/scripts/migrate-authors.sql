CREATE TABLE IF NOT EXISTS project_authors (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role       VARCHAR(50) NOT NULL DEFAULT 'Autor',
  added_at   TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(project_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_proj_authors_proj ON project_authors(project_id);

CREATE TABLE IF NOT EXISTS author_assignments (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id  UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  school_year VARCHAR(20) NOT NULL,
  chapter     VARCHAR(200) NOT NULL,
  due_date    DATE NOT NULL,
  notes       TEXT NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_assignments_proj ON author_assignments(project_id);
CREATE INDEX IF NOT EXISTS idx_assignments_user ON author_assignments(user_id);
CREATE INDEX IF NOT EXISTS idx_assignments_due  ON author_assignments(due_date);
