const { Pool, types } = require('pg');
// Return DATE columns as YYYY-MM-DD strings (not JS Date objects)
types.setTypeParser(1082, val => val);

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 10,           // t3.micro tem pouca RAM — não exagerar nas conexões
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
});

pool.on('error', (err) => {
  console.error('[db] client inesperado', err);
});

module.exports = {
  query: (text, params) => pool.query(text, params),
  pool,
};
