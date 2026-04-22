-- Add status and document linkage to author_assignments
ALTER TABLE author_assignments
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'pending';

ALTER TABLE author_assignments
  ADD COLUMN IF NOT EXISTS document_id UUID REFERENCES documents(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'author_assignments_status_check'
  ) THEN
    ALTER TABLE author_assignments
      ADD CONSTRAINT author_assignments_status_check
      CHECK (status IN ('pending','in_progress','delivered'));
  END IF;
END $$;
