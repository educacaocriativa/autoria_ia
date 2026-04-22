-- Migration: adiciona coluna pages à tabela projects
ALTER TABLE projects ADD COLUMN IF NOT EXISTS pages JSONB NOT NULL DEFAULT '[]';
