const { requireAuth } = require('../middleware/auth');
const db = require('../db/client');

async function routes(fastify) {

  // GET /api/calendar?year=YYYY&month=M
  // Returns events visible to the current user for the given month
  fastify.get('/', { preHandler: requireAuth }, async (req) => {
    const year  = parseInt(req.query.year  || new Date().getFullYear(),  10);
    const month = parseInt(req.query.month || new Date().getMonth() + 1, 10);

    const rangeStart = new Date(year, month - 1, 1).toISOString();
    const rangeEnd   = new Date(year, month,     1).toISOString(); // exclusive

    const { rows } = await db.query(
      `SELECT ce.id, ce.created_by, ce.title, ce.description, ce.event_type,
              ce.starts_at, ce.ends_at, ce.is_all_day, ce.color,
              ce.project_id, ce.target_all, ce.target_users,
              ce.meet_link, ce.address, ce.created_at,
              u.name AS creator_name, p.name AS project_name
       FROM calendar_events ce
       JOIN users u ON u.id = ce.created_by
       LEFT JOIN projects p ON p.id = ce.project_id AND NOT p.is_deleted
       WHERE NOT ce.is_deleted
         AND ce.starts_at >= $1 AND ce.starts_at < $2
         AND (
           ce.created_by = $3
           OR $3 = ANY(ce.target_users)
           OR (
             ce.target_all = TRUE
             AND EXISTS (
               SELECT 1 FROM project_authors pa
               JOIN projects owned ON owned.id = pa.project_id
                 AND NOT owned.is_deleted
                 AND owned.user_id = ce.created_by
               WHERE pa.user_id = $3
             )
           )
         )
       ORDER BY ce.starts_at ASC`,
      [rangeStart, rangeEnd, req.userId]
    );
    return rows;
  });

  // POST /api/calendar
  fastify.post('/', {
    preHandler: requireAuth,
    schema: {
      body: {
        type: 'object',
        required: ['title', 'starts_at'],
        properties: {
          title:        { type: 'string', maxLength: 500 },
          description:  { type: 'string' },
          event_type:   { type: 'string', enum: ['meeting', 'deadline', 'other'] },
          starts_at:    { type: 'string' },
          ends_at:      { type: ['string', 'null'] },
          is_all_day:   { type: 'boolean' },
          color:        { type: 'string', maxLength: 20 },
          project_id:   { type: ['string', 'null'] },
          target_all:   { type: 'boolean' },
          target_users: { type: 'array', items: { type: 'string' } },
        },
      },
    },
  }, async (req, reply) => {
    const {
      title,
      description   = null,
      event_type    = 'other',
      starts_at,
      ends_at       = null,
      is_all_day    = true,
      color         = '#3a7bc8',
      project_id    = null,
      target_all    = false,
      target_users  = [],
      meet_link     = null,
      address       = null,
    } = req.body;

    const { rows: [ev] } = await db.query(
      `INSERT INTO calendar_events
         (created_by, title, description, event_type, starts_at, ends_at,
          is_all_day, color, project_id, target_all, target_users, meet_link, address)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       RETURNING *`,
      [req.userId, title, description, event_type, starts_at, ends_at,
       is_all_day, color, project_id, target_all, target_users, meet_link, address]
    );
    return reply.code(201).send(ev);
  });

  // GET /api/calendar/:id
  fastify.get('/:id', { preHandler: requireAuth }, async (req, reply) => {
    const { rows: [ev] } = await db.query(
      `SELECT ce.*, u.name AS creator_name, p.name AS project_name
       FROM calendar_events ce
       JOIN users u ON u.id = ce.created_by
       LEFT JOIN projects p ON p.id = ce.project_id AND NOT p.is_deleted
       WHERE ce.id = $1 AND NOT ce.is_deleted
         AND (
           ce.created_by = $2
           OR $2 = ANY(ce.target_users)
           OR (
             ce.target_all = TRUE
             AND EXISTS (
               SELECT 1 FROM project_authors pa
               JOIN projects owned ON owned.id = pa.project_id
                 AND NOT owned.is_deleted AND owned.user_id = ce.created_by
               WHERE pa.user_id = $2
             )
           )
         )`,
      [req.params.id, req.userId]
    );
    if (!ev) return reply.code(404).send({ error: 'Evento não encontrado' });
    return ev;
  });

  // PUT /api/calendar/:id — only creator can update
  fastify.put('/:id', {
    preHandler: requireAuth,
    schema: { body: { type: 'object' } },
  }, async (req, reply) => {
    const allowed   = ['title','description','event_type','starts_at','ends_at','is_all_day','color','project_id','target_all','target_users','meet_link','address'];
    const arrayKeys = new Set(['target_users']);
    const fields = [], values = [];
    for (const key of allowed) {
      if (req.body[key] === undefined) continue;
      const val = req.body[key];
      values.push(arrayKeys.has(key) && Array.isArray(val) ? val : val);
      fields.push(`${key} = $${values.length}`);
    }
    if (!fields.length) return reply.code(400).send({ error: 'Nada para atualizar' });
    values.push(req.params.id, req.userId);
    const { rows: [ev] } = await db.query(
      `UPDATE calendar_events SET ${fields.join(', ')}
       WHERE id = $${values.length - 1} AND created_by = $${values.length} AND NOT is_deleted
       RETURNING *`,
      values
    );
    if (!ev) return reply.code(404).send({ error: 'Evento não encontrado ou sem permissão' });
    return ev;
  });

  // DELETE /api/calendar/:id — soft delete, creator only
  fastify.delete('/:id', { preHandler: requireAuth }, async (req, reply) => {
    const { rowCount } = await db.query(
      `UPDATE calendar_events SET is_deleted = TRUE
       WHERE id = $1 AND created_by = $2 AND NOT is_deleted`,
      [req.params.id, req.userId]
    );
    if (!rowCount) return reply.code(404).send({ error: 'Evento não encontrado ou sem permissão' });
    return { ok: true };
  });

  // GET /api/calendar/managed/authors — list authors of creator's projects (for targeting)
  fastify.get('/managed/authors', { preHandler: requireAuth }, async (req) => {
    const { rows } = await db.query(
      `SELECT DISTINCT u.id, u.name, u.email
       FROM project_authors pa
       JOIN projects p ON p.id = pa.project_id AND NOT p.is_deleted AND p.user_id = $1
       JOIN users u ON u.id = pa.user_id
       ORDER BY u.name ASC`,
      [req.userId]
    );
    return rows;
  });
}

module.exports = routes;
