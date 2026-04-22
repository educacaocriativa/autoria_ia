const { requireAuth } = require('../middleware/auth');
const db = require('../db/client');
const { S3Client, PutObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const crypto = require('crypto');
const path = require('path');

const s3Config = {
  region: process.env.AWS_REGION || 'us-east-1',
};
// MinIO / endpoint customizado (desenvolvimento local)
if (process.env.S3_ENDPOINT) {
  s3Config.endpoint = process.env.S3_ENDPOINT;
  s3Config.forcePathStyle = true; // obrigatório para MinIO
  s3Config.credentials = {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
  };
}
const s3 = new S3Client(s3Config);
const BUCKET = process.env.S3_BUCKET;
const MAX_BYTES = parseInt(process.env.MAX_UPLOAD_BYTES || '10485760', 10);
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/svg+xml']);

function s3PublicUrl(key) {
  if (process.env.S3_ENDPOINT) {
    // MinIO: http://localhost:9000/bucket/key
    return `${process.env.S3_ENDPOINT}/${BUCKET}/${key}`;
  }
  // AWS S3
  return `https://${BUCKET}.s3.${process.env.AWS_REGION || 'us-east-1'}.amazonaws.com/${key}`;
}

async function routes(fastify) {
  // Handler de upload compartilhado entre POST / e POST /upload
  async function handleUpload(req, reply) {
    const data = await req.file();
    if (!data) return reply.code(400).send({ error: 'Arquivo não enviado' });

    const { mimetype, filename, file } = data;
    if (!ALLOWED_MIME.has(mimetype)) {
      return reply.code(415).send({ error: 'Tipo de arquivo não suportado' });
    }

    const documentId = req.query.document_id || null;

    // Ler buffer e validar tamanho
    const chunks = [];
    let totalSize = 0;
    for await (const chunk of file) {
      totalSize += chunk.length;
      if (totalSize > MAX_BYTES) {
        return reply.code(413).send({ error: 'Arquivo muito grande (máx. 10 MB)' });
      }
      chunks.push(chunk);
    }
    const buffer = Buffer.concat(chunks);

    const ext = path.extname(filename || '').toLowerCase() || '.jpg';
    const s3Key = `uploads/${req.userId}/${crypto.randomUUID()}${ext}`;

    await s3.send(new PutObjectCommand({
      Bucket: BUCKET,
      Key: s3Key,
      Body: buffer,
      ContentType: mimetype,
      CacheControl: 'public, max-age=31536000',
    }));

    const { rows: [asset] } = await db.query(
      `INSERT INTO assets (user_id, document_id, filename, s3_key, size_bytes, mime_type)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, filename, s3_key, size_bytes, mime_type, created_at`,
      [req.userId, documentId, filename || 'upload', s3Key, totalSize, mimetype]
    );

    const url = s3PublicUrl(s3Key);
    return reply.code(201).send({ ...asset, url });
  }

  const uploadOpts = { preHandler: requireAuth, config: { rawBody: true } };
  fastify.post('/',       uploadOpts, handleUpload);
  fastify.post('/upload', uploadOpts, handleUpload);

  // GET /api/assets — lista assets do usuário
  fastify.get('/', { preHandler: requireAuth }, async (req) => {
    const { document_id } = req.query;
    const values = [req.userId];
    let filter = '';
    if (document_id) {
      values.push(document_id);
      filter = `AND document_id = $${values.length}`;
    }
    const { rows } = await db.query(
      `SELECT id, filename, s3_key, size_bytes, mime_type, document_id, created_at
       FROM assets WHERE user_id = $1 ${filter} ORDER BY created_at DESC`,
      values
    );
    return rows.map(r => ({ ...r, url: s3PublicUrl(r.s3_key) }));
  });

  // DELETE /api/assets/:id
  fastify.delete('/:id', { preHandler: requireAuth }, async (req, reply) => {
    const { rows } = await db.query(
      'SELECT s3_key FROM assets WHERE id = $1 AND user_id = $2',
      [req.params.id, req.userId]
    );
    if (!rows.length) return reply.code(404).send({ error: 'Asset não encontrado' });

    await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: rows[0].s3_key }));
    await db.query('DELETE FROM assets WHERE id = $1', [req.params.id]);
    return { ok: true };
  });
}

module.exports = routes;
