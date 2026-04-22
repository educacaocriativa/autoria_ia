const jwt = require('jsonwebtoken');

async function requireAuth(request, reply) {
  const header = request.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return reply.code(401).send({ error: 'Token não fornecido' });
  }

  const token = header.slice(7);
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    request.userId = payload.sub;
    request.userEmail = payload.email;
  } catch {
    return reply.code(401).send({ error: 'Token inválido ou expirado' });
  }
}

module.exports = { requireAuth };
