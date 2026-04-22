const { requireAuth } = require('../middleware/auth');
const db = require('../db/client');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
const crypto = require('crypto');

async function isAuthorInMyProjects(adminId, authorId) {
  const { rows: [row] } = await db.query(
    `SELECT 1 FROM project_authors pa
     JOIN projects p ON p.id = pa.project_id AND NOT p.is_deleted AND p.user_id = $1
     WHERE pa.user_id = $2 LIMIT 1`,
    [adminId, authorId]
  );
  return !!row;
}

async function routes(fastify) {

  // POST /api/admin/authors — create or find user, optionally link to project
  fastify.post('/authors', {
    preHandler: requireAuth,
    schema: {
      body: {
        type: 'object',
        required: ['name', 'email'],
        properties: {
          name:       { type: 'string', minLength: 2 },
          email:      { type: 'string' },
          password:   { type: 'string' },
          project_id: { type: 'string' },
          role:       { type: 'string' },
        },
      },
    },
  }, async (req, reply) => {
    const { name, email, password, project_id, role = 'Autor' } = req.body;

    let userId, isNew = false, tempPassword = null;

    const { rows: [existing] } = await db.query(
      'SELECT id FROM users WHERE LOWER(email) = LOWER($1)', [email]
    );

    if (existing) {
      userId = existing.id;
    } else {
      const pwd  = password || crypto.randomBytes(8).toString('base64url').slice(0, 12);
      const hash = await bcrypt.hash(pwd, 10);
      const { rows: [u] } = await db.query(
        'INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3) RETURNING id',
        [name, email.toLowerCase(), hash]
      );
      userId = u.id;
      isNew  = true;
      tempPassword = pwd;
    }

    // Optionally link to project
    if (project_id) {
      const { rows: [proj] } = await db.query(
        'SELECT id FROM projects WHERE id = $1 AND user_id = $2 AND NOT is_deleted',
        [project_id, req.userId]
      );
      if (proj) {
        await db.query(
          `INSERT INTO project_authors (project_id, user_id, role)
           VALUES ($1, $2, $3) ON CONFLICT (project_id, user_id) DO UPDATE SET role = $3`,
          [project_id, userId, role]
        );
      }
    }

    const { rows: [user] } = await db.query(
      'SELECT id, name, email, created_at FROM users WHERE id = $1', [userId]
    );

    // project_count for response
    const { rows: [cnt] } = await db.query(
      `SELECT COUNT(DISTINCT pa.project_id)::int AS project_count
       FROM project_authors pa
       JOIN projects p ON p.id = pa.project_id AND NOT p.is_deleted AND p.user_id = $1
       WHERE pa.user_id = $2`,
      [req.userId, userId]
    );

    return reply.code(201).send({
      ...user,
      project_count: cnt.project_count,
      roles: [],
      isNew,
      tempPassword,
    });
  });

  // GET /api/admin/authors — all authors in the admin's projects
  fastify.get('/authors', { preHandler: requireAuth }, async (req) => {
    const { rows } = await db.query(
      `SELECT u.id, u.name, u.email, u.created_at,
              COUNT(DISTINCT pa.project_id)::int AS project_count,
              ARRAY_AGG(DISTINCT pa.role) FILTER (WHERE pa.role IS NOT NULL) AS roles
       FROM users u
       JOIN project_authors pa ON pa.user_id = u.id
       JOIN projects p ON p.id = pa.project_id AND NOT p.is_deleted AND p.user_id = $1
       WHERE u.id != $1
       GROUP BY u.id
       ORDER BY u.name ASC`,
      [req.userId]
    );
    return rows;
  });

  // GET /api/admin/authors/:userId — detail + linked projects
  fastify.get('/authors/:userId', { preHandler: requireAuth }, async (req, reply) => {
    const { rows: [user] } = await db.query(
      'SELECT id, name, email, created_at FROM users WHERE id = $1',
      [req.params.userId]
    );
    if (!user) return reply.code(404).send({ error: 'Usuário não encontrado' });
    if (!await isAuthorInMyProjects(req.userId, req.params.userId))
      return reply.code(403).send({ error: 'Sem permissão' });

    const { rows: projects } = await db.query(
      `SELECT pa.role, pa.added_at,
              p.id AS project_id, p.name AS project_name,
              p.disciplines, p.school_years
       FROM project_authors pa
       JOIN projects p ON p.id = pa.project_id AND NOT p.is_deleted AND p.user_id = $1
       WHERE pa.user_id = $2
       ORDER BY p.name ASC`,
      [req.userId, req.params.userId]
    );

    const { rows: stats } = await db.query(
      `SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE aa.status = 'delivered')::int AS delivered,
        COUNT(*) FILTER (WHERE aa.status != 'delivered' AND aa.due_date < NOW())::int AS overdue
       FROM author_assignments aa
       JOIN projects p ON p.id = aa.project_id AND NOT p.is_deleted AND p.user_id = $1
       WHERE aa.user_id = $2`,
      [req.userId, req.params.userId]
    );

    return { ...user, projects, stats: stats[0] };
  });

  // PUT /api/admin/authors/:userId — update name and/or email
  fastify.put('/authors/:userId', {
    preHandler: requireAuth,
    schema: {
      body: {
        type: 'object',
        properties: {
          name:  { type: 'string', minLength: 2 },
          email: { type: 'string' },
        },
      },
    },
  }, async (req, reply) => {
    if (!await isAuthorInMyProjects(req.userId, req.params.userId))
      return reply.code(403).send({ error: 'Sem permissão' });

    const { name, email } = req.body;
    const sets = [], vals = [];
    if (name)  { vals.push(name);                sets.push(`name = $${vals.length}`); }
    if (email) { vals.push(email.toLowerCase()); sets.push(`email = $${vals.length}`); }
    if (!sets.length) return reply.code(400).send({ error: 'Nada para atualizar' });

    vals.push(req.params.userId);
    try {
      const { rows: [u] } = await db.query(
        `UPDATE users SET ${sets.join(', ')} WHERE id = $${vals.length} RETURNING id, name, email`,
        vals
      );
      return u;
    } catch (err) {
      if (err.code === '23505') return reply.code(409).send({ error: 'E-mail já cadastrado' });
      throw err;
    }
  });

  // DELETE /api/admin/authors/:userId — remove from all admin's projects
  fastify.delete('/authors/:userId', { preHandler: requireAuth }, async (req, reply) => {
    if (!await isAuthorInMyProjects(req.userId, req.params.userId))
      return reply.code(403).send({ error: 'Sem permissão' });

    await db.query(
      `DELETE FROM project_authors
       WHERE user_id = $2
         AND project_id IN (SELECT id FROM projects WHERE user_id = $1 AND NOT is_deleted)`,
      [req.userId, req.params.userId]
    );
    return { ok: true };
  });

  // POST /api/admin/authors/:userId/projects — link to a project
  fastify.post('/authors/:userId/projects', {
    preHandler: requireAuth,
    schema: {
      body: {
        type: 'object',
        required: ['project_id', 'role'],
        properties: {
          project_id: { type: 'string' },
          role:       { type: 'string' },
        },
      },
    },
  }, async (req, reply) => {
    const { rows: [proj] } = await db.query(
      'SELECT id, name FROM projects WHERE id = $1 AND user_id = $2 AND NOT is_deleted',
      [req.body.project_id, req.userId]
    );
    if (!proj) return reply.code(404).send({ error: 'Projeto não encontrado' });

    const { rows: [pa] } = await db.query(
      `INSERT INTO project_authors (project_id, user_id, role)
       VALUES ($1, $2, $3)
       ON CONFLICT (project_id, user_id) DO UPDATE SET role = $3
       RETURNING role, added_at, project_id`,
      [req.body.project_id, req.params.userId, req.body.role]
    );
    return reply.code(201).send({ ...pa, project_name: proj.name });
  });

  // DELETE /api/admin/authors/:userId/projects/:projectId — unlink from project
  fastify.delete('/authors/:userId/projects/:projectId', { preHandler: requireAuth }, async (req, reply) => {
    const { rows: [proj] } = await db.query(
      'SELECT id FROM projects WHERE id = $1 AND user_id = $2 AND NOT is_deleted',
      [req.params.projectId, req.userId]
    );
    if (!proj) return reply.code(404).send({ error: 'Projeto não encontrado' });

    const { rowCount } = await db.query(
      'DELETE FROM project_authors WHERE project_id = $1 AND user_id = $2',
      [req.params.projectId, req.params.userId]
    );
    if (!rowCount) return reply.code(404).send({ error: 'Vínculo não encontrado' });
    return { ok: true };
  });

  // POST /api/admin/impersonate/:userId — generate session token for author
  fastify.post('/impersonate/:userId', { preHandler: requireAuth }, async (req, reply) => {
    if (!await isAuthorInMyProjects(req.userId, req.params.userId))
      return reply.code(403).send({ error: 'Sem permissão para acessar como este usuário' });

    const { rows: [user] } = await db.query(
      'SELECT id, email, name FROM users WHERE id = $1',
      [req.params.userId]
    );
    if (!user) return reply.code(404).send({ error: 'Usuário não encontrado' });

    // Token de 2h para sessão de trabalho do autor
    const accessToken = jwt.sign(
      { sub: user.id, email: user.email },
      process.env.JWT_SECRET,
      { expiresIn: '2h' }
    );

    return { accessToken, user };
  });
}

module.exports = routes;
