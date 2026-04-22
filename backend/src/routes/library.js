const { requireAuth } = require('../middleware/auth');
const db = require('../db/client');
const { S3Client, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const path = require('path');

const s3Config = { region: process.env.AWS_REGION || 'us-east-1' };
if (process.env.S3_ENDPOINT) {
  s3Config.endpoint = process.env.S3_ENDPOINT;
  s3Config.forcePathStyle = true;
  s3Config.credentials = {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
  };
}
const s3 = new S3Client(s3Config);
const BUCKET = process.env.S3_BUCKET;

function s3PublicUrl(key) {
  if (process.env.S3_ENDPOINT) return `${process.env.S3_ENDPOINT}/${BUCKET}/${key}`;
  return `https://${BUCKET}.s3.${process.env.AWS_REGION || 'us-east-1'}.amazonaws.com/${key}`;
}

async function routes(fastify) {
  // GET /api/library
  fastify.get('/', { preHandler: requireAuth }, async (req) => {
    const { rows } = await db.query(
      `SELECT id, filename, s3_key, file_size_bytes, school_stage, school_year,
              discipline, chapter, version, created_at, document_id
       FROM library_exports
       WHERE user_id = $1
       ORDER BY created_at DESC`,
      [req.userId]
    );
    return rows.map(r => ({ ...r, url: s3PublicUrl(r.s3_key) }));
  });

  // DELETE /api/library/:id
  fastify.delete('/:id', { preHandler: requireAuth }, async (req, reply) => {
    const { rows } = await db.query(
      'SELECT s3_key FROM library_exports WHERE id = $1 AND user_id = $2',
      [req.params.id, req.userId]
    );
    if (!rows.length) return reply.code(404).send({ error: 'Exportação não encontrada' });

    await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: rows[0].s3_key }));
    await db.query('DELETE FROM library_exports WHERE id = $1', [req.params.id]);
    return { ok: true };
  });
}

module.exports = routes;
