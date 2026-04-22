#!/usr/bin/env bash
# Cria usuário, banco e aplica o schema
set -e

DB_USER=${DB_USER:-autoria}
DB_PASS=${DB_PASS:-autoria123}
DB_NAME=${DB_NAME:-autoria_ia}

echo "→ Criando usuário e banco..."
sudo -u postgres psql <<SQL
  DO \$\$ BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '${DB_USER}') THEN
      CREATE ROLE ${DB_USER} WITH LOGIN PASSWORD '${DB_PASS}';
    END IF;
  END \$\$;
  CREATE DATABASE ${DB_NAME} OWNER ${DB_USER} ENCODING 'UTF8' TEMPLATE template0;
SQL

echo "→ Aplicando schema..."
PGPASSWORD=${DB_PASS} psql -U ${DB_USER} -d ${DB_NAME} -f "$(dirname "$0")/../src/db/schema.sql"

echo "✓ Banco configurado: ${DB_NAME}"
