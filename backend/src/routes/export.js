const { requireAuth } = require('../middleware/auth');
const db = require('../db/client');
const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
const { exec } = require('child_process');
const { promisify } = require('util');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const execAsync = promisify(exec);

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
const MAX_PDF_BYTES = parseInt(process.env.MAX_EXPORT_BYTES || '104857600', 10); // 100 MB

function s3PublicUrl(key) {
  if (process.env.S3_ENDPOINT) return `${process.env.S3_ENDPOINT}/${BUCKET}/${key}`;
  return `https://${BUCKET}.s3.${process.env.AWS_REGION || 'us-east-1'}.amazonaws.com/${key}`;
}

async function tryGhostscriptCMYK(pdfBuffer) {
  const tmpIn  = path.join(os.tmpdir(), `export_in_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.pdf`);
  const tmpOut = path.join(os.tmpdir(), `export_out_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.pdf`);
  await fs.writeFile(tmpIn, pdfBuffer);
  try {
    await execAsync(
      `gs -dBATCH -dNOPAUSE -dQUIET -sDEVICE=pdfwrite ` +
      `-sProcessColorModel=DeviceCMYK -sColorConversionStrategy=CMYK ` +
      `-dOverrideICC -dCompatibilityLevel=1.4 ` +
      `-sOutputFile="${tmpOut}" "${tmpIn}"`,
      { timeout: 60000 }
    );
    const result = await fs.readFile(tmpOut);
    return { buffer: result, cmyk: true };
  } catch {
    // Ghostscript not available or failed — return original RGB PDF
    return { buffer: pdfBuffer, cmyk: false };
  } finally {
    await fs.unlink(tmpIn).catch(() => {});
    await fs.unlink(tmpOut).catch(() => {});
  }
}

async function routes(fastify) {
  // POST /api/export/pdf
  fastify.post('/pdf', { preHandler: requireAuth }, async (req, reply) => {
    const parts = req.parts();
    let pdfBuffer = null;
    let school_stage = '', school_year = '', discipline = '', chapter = '', document_id = null;

    for await (const part of parts) {
      if (part.type === 'file' && part.fieldname === 'pdf') {
        const chunks = [];
        let total = 0;
        for await (const chunk of part.file) {
          total += chunk.length;
          if (total > MAX_PDF_BYTES) return reply.code(413).send({ error: 'PDF muito grande' });
          chunks.push(chunk);
        }
        pdfBuffer = Buffer.concat(chunks);
      } else if (part.type === 'field') {
        if (part.fieldname === 'school_stage') school_stage = part.value;
        if (part.fieldname === 'school_year')  school_year  = part.value;
        if (part.fieldname === 'discipline')   discipline   = part.value;
        if (part.fieldname === 'chapter')      chapter      = part.value;
        if (part.fieldname === 'document_id')  document_id  = part.value || null;
      }
    }

    if (!pdfBuffer) return reply.code(400).send({ error: 'PDF não enviado' });

    // Determine next version for this combination
    const { rows: [vRow] } = await db.query(
      `SELECT COALESCE(MAX(version), 0) + 1 AS next_version
       FROM library_exports
       WHERE user_id=$1 AND school_stage=$2 AND school_year=$3 AND discipline=$4 AND chapter=$5`,
      [req.userId, school_stage, school_year, discipline, chapter]
    );
    const version = vRow.next_version;

    // Build filename: F1_3ano_historia_cap3_v1
    const safePart = (s) => s.trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9\-_]/g, '') || 'x';
    const baseName = [school_stage, school_year, discipline, chapter]
      .map(safePart).join('_');
    const filename = `${baseName}_v${version}.pdf`;

    // Try CMYK conversion
    const { buffer: finalBuffer, cmyk } = await tryGhostscriptCMYK(pdfBuffer);

    // Upload to S3
    const s3Key = `exports/${req.userId}/${crypto.randomUUID()}/${filename}`;
    await s3.send(new PutObjectCommand({
      Bucket: BUCKET,
      Key: s3Key,
      Body: finalBuffer,
      ContentType: 'application/pdf',
      ContentDisposition: `attachment; filename="${filename}"`,
      CacheControl: 'private, max-age=86400',
    }));

    // Create library record
    const { rows: [record] } = await db.query(
      `INSERT INTO library_exports
         (user_id, document_id, filename, s3_key, file_size_bytes, school_stage, school_year, discipline, chapter, version)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       RETURNING id, filename, s3_key, file_size_bytes, school_stage, school_year, discipline, chapter, version, created_at`,
      [req.userId, document_id, filename, s3Key, finalBuffer.length,
       school_stage, school_year, discipline, chapter, version]
    );

    return reply.code(201).send({ ...record, url: s3PublicUrl(s3Key), cmyk });
  });
}

module.exports = routes;
