const { requireAuth } = require('../middleware/auth');
const db = require('../db/client');

async function routes(fastify) {

  // GET /api/assignments/mine — the current user's own assignments
  fastify.get('/mine', { preHandler: requireAuth }, async (req) => {
    const { rows } = await db.query(
      `SELECT aa.id, aa.project_id, aa.user_id, aa.school_year, aa.chapter,
              aa.due_date, aa.notes, aa.status, aa.document_id, aa.created_at,
              p.name AS project_name, p.disciplines
       FROM author_assignments aa
       JOIN projects p ON p.id = aa.project_id AND NOT p.is_deleted
       WHERE aa.user_id = $1
       ORDER BY aa.due_date ASC NULLS LAST, aa.created_at ASC`,
      [req.userId]
    );
    return rows;
  });

  // GET /api/assignments/managed — assignments for projects the user owns
  fastify.get('/managed', { preHandler: requireAuth }, async (req) => {
    const { rows } = await db.query(
      `SELECT aa.id, aa.project_id, aa.user_id, aa.school_year, aa.chapter,
              aa.due_date, aa.notes, aa.status, aa.document_id, aa.created_at,
              u.name  AS author_name,
              u.email AS author_email,
              p.name  AS project_name,
              p.disciplines
       FROM author_assignments aa
       JOIN projects p ON p.id = aa.project_id AND NOT p.is_deleted AND p.user_id = $1
       JOIN users u ON u.id = aa.user_id
       ORDER BY u.name ASC, aa.due_date ASC NULLS LAST`,
      [req.userId]
    );
    return rows;
  });

  // GET /api/assignments/:id — single assignment (owner or project owner)
  fastify.get('/:id', { preHandler: requireAuth }, async (req, reply) => {
    const { rows: [aa] } = await db.query(
      `SELECT aa.*, p.name AS project_name, p.disciplines, p.user_id AS project_owner_id
       FROM author_assignments aa
       JOIN projects p ON p.id = aa.project_id AND NOT p.is_deleted
       WHERE aa.id = $1 AND (aa.user_id = $2 OR p.user_id = $2)`,
      [req.params.id, req.userId]
    );
    if (!aa) return reply.code(404).send({ error: 'Atribuição não encontrada' });
    return aa;
  });

  // PATCH /api/assignments/:id — update status and/or document_id
  fastify.patch('/:id', {
    preHandler: requireAuth,
    schema: {
      body: {
        type: 'object',
        properties: {
          status:      { type: 'string', enum: ['pending', 'in_progress', 'delivered'] },
          document_id: { type: ['string', 'null'] },
        },
      },
    },
  }, async (req, reply) => {
    const { rows: [aa] } = await db.query(
      `SELECT aa.user_id, p.user_id AS project_owner_id
       FROM author_assignments aa
       JOIN projects p ON p.id = aa.project_id AND NOT p.is_deleted
       WHERE aa.id = $1`,
      [req.params.id]
    );
    if (!aa) return reply.code(404).send({ error: 'Atribuição não encontrada' });
    if (aa.user_id !== req.userId && aa.project_owner_id !== req.userId)
      return reply.code(403).send({ error: 'Sem permissão' });

    const { status, document_id } = req.body;
    const sets = [], vals = [];
    if (status      !== undefined) { vals.push(status);      sets.push(`status = $${vals.length}`); }
    if (document_id !== undefined) { vals.push(document_id); sets.push(`document_id = $${vals.length}`); }
    if (!sets.length) return reply.code(400).send({ error: 'Nada para atualizar' });

    vals.push(req.params.id);
    const { rows: [updated] } = await db.query(
      `UPDATE author_assignments SET ${sets.join(', ')} WHERE id = $${vals.length} RETURNING *`,
      vals
    );
    return updated;
  });
}

module.exports = routes;
