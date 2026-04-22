const { requireAuth } = require('../middleware/auth');
const db = require('../db/client');

async function routes(fastify) {

  // GET /api/projects
  fastify.get('/', { preHandler: requireAuth }, async (req) => {
    const { rows } = await db.query(
      `SELECT p.id, p.name, p.disciplines, p.school_years, p.page_format, p.chapters, p.boxes,
              p.created_at, p.updated_at,
              COUNT(DISTINCT pa.user_id)::int            AS author_count,
              COUNT(DISTINCT aa.id)::int                 AS assignment_count,
              COUNT(DISTINCT aa.id) FILTER (WHERE aa.status = 'delivered')::int AS delivered_count
       FROM projects p
       LEFT JOIN project_authors pa ON pa.project_id = p.id
       LEFT JOIN author_assignments aa ON aa.project_id = p.id
       WHERE p.user_id = $1 AND NOT p.is_deleted
       GROUP BY p.id
       ORDER BY p.updated_at DESC`,
      [req.userId]
    );
    return rows;
  });

  // POST /api/projects
  fastify.post('/', {
    preHandler: requireAuth,
    schema: {
      body: {
        type: 'object',
        required: ['name'],
        properties: {
          name:         { type: 'string', maxLength: 500 },
          disciplines:  { type: 'array', items: { type: 'string' } },
          school_years: { type: 'array', items: { type: 'string' } },
          page_format:  { type: 'object' },
          chapters:     { type: 'object' },
          boxes:        { type: 'array' },
          styles:       { type: 'object' },
        },
      },
    },
  }, async (req, reply) => {
    const { name, disciplines = [], school_years = [], page_format, chapters, boxes = [], styles = {} } = req.body;
    const { rows: [proj] } = await db.query(
      `INSERT INTO projects (user_id, name, disciplines, school_years, page_format, chapters, boxes, styles)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       RETURNING *`,
      [
        req.userId, name,
        disciplines, school_years,
        JSON.stringify(page_format ?? { width: 20.5, height: 27.5, label: '20,5 × 27,5 cm', margins: { top: 3, bottom: 3, left: 2, right: 2 } }),
        JSON.stringify(chapters   ?? { min_pages: 8, max_pages: 16 }),
        JSON.stringify(boxes),
        JSON.stringify(styles),
      ]
    );
    return reply.code(201).send(proj);
  });

  // GET /api/projects/:id — owner OR linked author can read
  fastify.get('/:id', { preHandler: requireAuth }, async (req, reply) => {
    const { rows } = await db.query(
      `SELECT p.* FROM projects p
       WHERE p.id = $1 AND NOT p.is_deleted
         AND (p.user_id = $2
              OR EXISTS (SELECT 1 FROM project_authors pa WHERE pa.project_id = p.id AND pa.user_id = $2))`,
      [req.params.id, req.userId]
    );
    if (!rows.length) return reply.code(404).send({ error: 'Projeto não encontrado' });
    return rows[0];
  });

  // PUT /api/projects/:id
  fastify.put('/:id', {
    preHandler: requireAuth,
    schema: { body: { type: 'object' } },
  }, async (req, reply) => {
    const fields = [], values = [];
    const allowed = ['name','disciplines','school_years','page_format','chapters','boxes','styles','pages'];
    const jsonbCols = new Set(['page_format','chapters','boxes','styles','pages']);
    for (const key of allowed) {
      if (req.body[key] === undefined) continue;
      const val = req.body[key];
      values.push(jsonbCols.has(key) && typeof val === 'object' ? JSON.stringify(val) : val);
      fields.push(`${key} = $${values.length}`);
    }
    if (!fields.length) return reply.code(400).send({ error: 'Nada para atualizar' });
    values.push(req.params.id, req.userId);
    const { rows } = await db.query(
      `UPDATE projects SET ${fields.join(',')} WHERE id=$${values.length-1} AND user_id=$${values.length} AND NOT is_deleted RETURNING *`,
      values
    );
    if (!rows.length) return reply.code(404).send({ error: 'Projeto não encontrado' });
    return rows[0];
  });

  // DELETE /api/projects/:id
  fastify.delete('/:id', { preHandler: requireAuth }, async (req, reply) => {
    const { rowCount } = await db.query(
      'UPDATE projects SET is_deleted=TRUE WHERE id=$1 AND user_id=$2 AND NOT is_deleted',
      [req.params.id, req.userId]
    );
    if (!rowCount) return reply.code(404).send({ error: 'Projeto não encontrado' });
    return { ok: true };
  });
}

module.exports = routes;
