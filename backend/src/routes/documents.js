const { requireAuth } = require('../middleware/auth');
const db = require('../db/client');

async function routes(fastify) {
  // GET /api/documents — lista documentos do usuário
  fastify.get('/', { preHandler: requireAuth }, async (req) => {
    const { rows } = await db.query(
      `SELECT id, title, created_at, updated_at
       FROM documents
       WHERE user_id = $1 AND NOT is_deleted
       ORDER BY updated_at DESC`,
      [req.userId]
    );
    return rows;
  });

  // POST /api/documents — cria documento
  fastify.post('/', {
    preHandler: requireAuth,
    schema: {
      body: {
        type: 'object',
        properties: {
          title: { type: 'string', maxLength: 500 },
          state: { type: 'object' },
        },
      },
    },
  }, async (req, reply) => {
    const title = req.body.title || 'Sem título';
    const state = req.body.state || { flow: [], pages: [{ template: 'miolo', anchors: [], floats: [] }] };
    const { rows: [doc] } = await db.query(
      `INSERT INTO documents (user_id, title, state)
       VALUES ($1, $2, $3)
       RETURNING id, title, state, created_at, updated_at`,
      [req.userId, title, JSON.stringify(state)]
    );
    return reply.code(201).send(doc);
  });

  // GET /api/documents/:id
  fastify.get('/:id', { preHandler: requireAuth }, async (req, reply) => {
    const { rows } = await db.query(
      `SELECT id, title, state, created_at, updated_at
       FROM documents
       WHERE id = $1 AND user_id = $2 AND NOT is_deleted`,
      [req.params.id, req.userId]
    );
    if (!rows.length) return reply.code(404).send({ error: 'Documento não encontrado' });
    return rows[0];
  });

  // PUT /api/documents/:id — atualiza título e/ou state
  fastify.put('/:id', {
    preHandler: requireAuth,
    schema: {
      body: {
        type: 'object',
        properties: {
          title: { type: 'string', maxLength: 500 },
          state: { type: 'object' },
        },
      },
    },
  }, async (req, reply) => {
    const fields = [];
    const values = [];

    if (req.body.title !== undefined) {
      values.push(req.body.title);
      fields.push(`title = $${values.length}`);
    }
    if (req.body.state !== undefined) {
      values.push(JSON.stringify(req.body.state));
      fields.push(`state = $${values.length}`);
    }
    if (!fields.length) return reply.code(400).send({ error: 'Nada para atualizar' });

    values.push(req.params.id, req.userId);
    const { rows } = await db.query(
      `UPDATE documents SET ${fields.join(', ')}
       WHERE id = $${values.length - 1} AND user_id = $${values.length} AND NOT is_deleted
       RETURNING id, title, state, updated_at`,
      values
    );
    if (!rows.length) return reply.code(404).send({ error: 'Documento não encontrado' });
    return rows[0];
  });

  // DELETE /api/documents/:id — soft delete
  fastify.delete('/:id', { preHandler: requireAuth }, async (req, reply) => {
    const { rowCount } = await db.query(
      `UPDATE documents SET is_deleted = TRUE
       WHERE id = $1 AND user_id = $2 AND NOT is_deleted`,
      [req.params.id, req.userId]
    );
    if (!rowCount) return reply.code(404).send({ error: 'Documento não encontrado' });
    return { ok: true };
  });
}

module.exports = routes;
