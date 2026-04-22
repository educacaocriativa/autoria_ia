const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const db = require('../db/client');

const SALT_ROUNDS = 12;
const REFRESH_DAYS = parseInt(process.env.REFRESH_TOKEN_EXPIRES_DAYS || '7', 10);

function hashToken(raw) {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function issueAccessToken(user) {
  return jwt.sign(
    { sub: user.id, email: user.email },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '15m' }
  );
}

async function issueRefreshToken(userId) {
  const raw = crypto.randomBytes(48).toString('hex');
  const expiresAt = new Date(Date.now() + REFRESH_DAYS * 86400_000);
  await db.query(
    'INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)',
    [userId, hashToken(raw), expiresAt]
  );
  return { raw, expiresAt };
}

function setRefreshCookie(reply, raw, expiresAt) {
  reply.setCookie('refresh_token', raw, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/api/auth',
    expires: expiresAt,
  });
}

async function routes(fastify) {
  // POST /api/auth/register
  fastify.post('/register', {
    schema: {
      body: {
        type: 'object',
        required: ['email', 'name', 'password'],
        properties: {
          email:    { type: 'string', format: 'email', maxLength: 255 },
          name:     { type: 'string', minLength: 2, maxLength: 255 },
          password: { type: 'string', minLength: 8, maxLength: 128 },
        },
      },
    },
  }, async (req, reply) => {
    const { email, name, password } = req.body;
    const { rows } = await db.query('SELECT id FROM users WHERE email = $1', [email.toLowerCase()]);
    if (rows.length) return reply.code(409).send({ error: 'E-mail já cadastrado' });

    const password_hash = await bcrypt.hash(password, SALT_ROUNDS);
    const { rows: [user] } = await db.query(
      'INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3) RETURNING id, email, name',
      [email.toLowerCase(), name, password_hash]
    );

    const accessToken = issueAccessToken(user);
    const { raw, expiresAt } = await issueRefreshToken(user.id);
    setRefreshCookie(reply, raw, expiresAt);

    return reply.code(201).send({ accessToken, user: { id: user.id, email: user.email, name: user.name } });
  });

  // POST /api/auth/login
  fastify.post('/login', {
    schema: {
      body: {
        type: 'object',
        required: ['email', 'password'],
        properties: {
          email:    { type: 'string', format: 'email' },
          password: { type: 'string' },
        },
      },
    },
  }, async (req, reply) => {
    const { email, password } = req.body;
    const { rows } = await db.query(
      'SELECT id, email, name, password_hash FROM users WHERE email = $1',
      [email.toLowerCase()]
    );
    const user = rows[0];
    const valid = user && await bcrypt.compare(password, user.password_hash);
    if (!valid) return reply.code(401).send({ error: 'Credenciais inválidas' });

    const accessToken = issueAccessToken(user);
    const { raw, expiresAt } = await issueRefreshToken(user.id);
    setRefreshCookie(reply, raw, expiresAt);

    return { accessToken, user: { id: user.id, email: user.email, name: user.name } };
  });

  // POST /api/auth/refresh
  fastify.post('/refresh', async (req, reply) => {
    const raw = req.cookies?.refresh_token;
    if (!raw) return reply.code(401).send({ error: 'Refresh token ausente' });

    const { rows } = await db.query(
      'SELECT rt.id, rt.user_id, u.email, u.name FROM refresh_tokens rt JOIN users u ON u.id = rt.user_id WHERE rt.token_hash = $1 AND rt.expires_at > NOW()',
      [hashToken(raw)]
    );
    if (!rows.length) return reply.code(401).send({ error: 'Sessão inválida ou expirada' });

    const { id: rtId, user_id, email, name } = rows[0];
    await db.query('DELETE FROM refresh_tokens WHERE id = $1', [rtId]);

    const user = { id: user_id, email, name };
    const accessToken = issueAccessToken(user);
    const { raw: newRaw, expiresAt } = await issueRefreshToken(user_id);
    setRefreshCookie(reply, newRaw, expiresAt);

    return { accessToken, user };
  });

  // GET /api/auth/me
  fastify.get('/me', { preHandler: require('../middleware/auth').requireAuth }, async (req) => {
    const { rows: [user] } = await db.query(
      'SELECT id, name, email, created_at FROM users WHERE id = $1',
      [req.userId]
    );
    return user;
  });

  // POST /api/auth/logout
  fastify.post('/logout', async (req, reply) => {
    const raw = req.cookies?.refresh_token;
    if (raw) {
      await db.query('DELETE FROM refresh_tokens WHERE token_hash = $1', [hashToken(raw)]);
    }
    reply.clearCookie('refresh_token', { path: '/api/auth' });
    return { ok: true };
  });
}

module.exports = routes;
