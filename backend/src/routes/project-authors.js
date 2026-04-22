const { requireAuth } = require('../middleware/auth');
const db = require('../db/client');
const bcrypt = require('bcrypt');
const crypto = require('crypto');

async function routes(fastify) {

  // Verifica ownership do projeto
  async function ownedProject(projectId, userId) {
    const { rows: [p] } = await db.query(
      'SELECT id FROM projects WHERE id=$1 AND user_id=$2 AND NOT is_deleted',
      [projectId, userId]
    );
    return p || null;
  }

  // GET /api/projects/:id/users/available — all users not yet linked
  fastify.get('/:id/users/available', { preHandler: requireAuth }, async (req, reply) => {
    if (!await ownedProject(req.params.id, req.userId))
      return reply.code(404).send({ error: 'Projeto não encontrado' });
    const { rows } = await db.query(
      `SELECT u.id, u.name, u.email
       FROM users u
       WHERE NOT EXISTS (
           SELECT 1 FROM project_authors pa
           WHERE pa.project_id = $1 AND pa.user_id = u.id
         )
         AND u.id != $2
       ORDER BY u.name ASC`,
      [req.params.id, req.userId]
    );
    return rows;
  });

  // GET /api/projects/:id/users/search?q=
  fastify.get('/:id/users/search', { preHandler: requireAuth }, async (req, reply) => {
    if (!await ownedProject(req.params.id, req.userId))
      return reply.code(404).send({ error: 'Projeto não encontrado' });
    const q = (req.query.q || '').trim();
    if (q.length < 2) return [];
    const { rows } = await db.query(
      `SELECT u.id, u.name, u.email
       FROM users u
       WHERE (LOWER(u.name) LIKE $1 OR LOWER(u.email) LIKE $1)
         AND NOT EXISTS (
           SELECT 1 FROM project_authors pa
           WHERE pa.project_id = $2 AND pa.user_id = u.id
         )
         AND u.id != $3
       ORDER BY u.name ASC
       LIMIT 10`,
      ['%' + q.toLowerCase() + '%', req.params.id, req.userId]
    );
    return rows;
  });

  // GET /api/projects/:id/authors
  fastify.get('/:id/authors', { preHandler: requireAuth }, async (req, reply) => {
    if (!await ownedProject(req.params.id, req.userId))
      return reply.code(404).send({ error: 'Projeto não encontrado' });

    const { rows: authors } = await db.query(
      `SELECT pa.id, pa.user_id, pa.role, pa.added_at, u.name, u.email
       FROM project_authors pa
       JOIN users u ON u.id = pa.user_id
       WHERE pa.project_id = $1
       ORDER BY pa.added_at ASC`,
      [req.params.id]
    );

    const { rows: assignments } = await db.query(
      `SELECT id, user_id, school_year, chapter, due_date, notes, created_at
       FROM author_assignments
       WHERE project_id = $1
       ORDER BY due_date ASC, created_at ASC`,
      [req.params.id]
    );

    // Attach assignments to each author
    return authors.map(a => ({
      ...a,
      assignments: assignments.filter(x => x.user_id === a.user_id),
    }));
  });

  // POST /api/projects/:id/authors
  fastify.post('/:id/authors', {
    preHandler: requireAuth,
    schema: {
      body: {
        type: 'object',
        required: ['name', 'email', 'role'],
        properties: {
          name:     { type: 'string', minLength: 2 },
          email:    { type: 'string' },
          password: { type: 'string' },
          role:     { type: 'string' },
        },
      },
    },
  }, async (req, reply) => {
    if (!await ownedProject(req.params.id, req.userId))
      return reply.code(404).send({ error: 'Projeto não encontrado' });

    const { name, email, password, role = 'Autor' } = req.body;
    let userId, isNew = false, tempPassword = null;

    const { rows: [existing] } = await db.query(
      'SELECT id FROM users WHERE LOWER(email)=LOWER($1)', [email]
    );

    if (existing) {
      userId = existing.id;
    } else {
      const pwd = password || crypto.randomBytes(8).toString('base64url').slice(0, 12);
      const hash = await bcrypt.hash(pwd, 10);
      const { rows: [u] } = await db.query(
        'INSERT INTO users (name, email, password_hash) VALUES ($1,$2,$3) RETURNING id',
        [name, email, hash]
      );
      userId = u.id;
      isNew = true;
      tempPassword = pwd;
    }

    await db.query(
      `INSERT INTO project_authors (project_id, user_id, role)
       VALUES ($1,$2,$3)
       ON CONFLICT (project_id, user_id) DO UPDATE SET role = $3`,
      [req.params.id, userId, role]
    );

    const { rows: [author] } = await db.query(
      `SELECT pa.id, pa.user_id, pa.role, pa.added_at, u.name, u.email
       FROM project_authors pa JOIN users u ON u.id = pa.user_id
       WHERE pa.project_id=$1 AND pa.user_id=$2`,
      [req.params.id, userId]
    );

    return reply.code(201).send({ ...author, assignments: [], isNew, tempPassword });
  });

  // DELETE /api/projects/:id/authors/:userId
  fastify.delete('/:id/authors/:userId', { preHandler: requireAuth }, async (req, reply) => {
    if (!await ownedProject(req.params.id, req.userId))
      return reply.code(404).send({ error: 'Projeto não encontrado' });

    const { rowCount } = await db.query(
      'DELETE FROM project_authors WHERE project_id=$1 AND user_id=$2',
      [req.params.id, req.params.userId]
    );
    if (!rowCount) return reply.code(404).send({ error: 'Autor não encontrado' });
    return { ok: true };
  });

  // POST /api/projects/:id/assignments
  fastify.post('/:id/assignments', {
    preHandler: requireAuth,
    schema: {
      body: {
        type: 'object',
        required: ['user_id', 'school_year', 'chapter', 'due_date'],
        properties: {
          user_id:     { type: 'string' },
          school_year: { type: 'string' },
          chapter:     { type: 'string' },
          due_date:    { type: 'string' },
          notes:       { type: 'string' },
        },
      },
    },
  }, async (req, reply) => {
    if (!await ownedProject(req.params.id, req.userId))
      return reply.code(404).send({ error: 'Projeto não encontrado' });

    const { user_id, school_year, chapter, due_date, notes = '' } = req.body;

    // Confirm author is linked to project
    const { rows: [link] } = await db.query(
      'SELECT id FROM project_authors WHERE project_id=$1 AND user_id=$2',
      [req.params.id, user_id]
    );
    if (!link) return reply.code(400).send({ error: 'Autor não vinculado a este projeto' });

    const { rows: [row] } = await db.query(
      `INSERT INTO author_assignments (project_id, user_id, school_year, chapter, due_date, notes)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [req.params.id, user_id, school_year, chapter, due_date, notes]
    );
    return reply.code(201).send(row);
  });

  // DELETE /api/projects/:id/assignments/:assignId
  fastify.delete('/:id/assignments/:assignId', { preHandler: requireAuth }, async (req, reply) => {
    if (!await ownedProject(req.params.id, req.userId))
      return reply.code(404).send({ error: 'Projeto não encontrado' });

    const { rowCount } = await db.query(
      'DELETE FROM author_assignments WHERE id=$1 AND project_id=$2',
      [req.params.assignId, req.params.id]
    );
    if (!rowCount) return reply.code(404).send({ error: 'Atribuição não encontrada' });
    return { ok: true };
  });
}

module.exports = routes;
