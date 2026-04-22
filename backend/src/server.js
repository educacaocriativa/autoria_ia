require('dotenv').config({ override: true });
const fastify = require('fastify')({ logger: { level: process.env.LOG_LEVEL || 'info' } });

async function build() {
  await fastify.register(require('@fastify/compress'));
  await fastify.register(require('@fastify/multipart'), { limits: { fileSize: parseInt(process.env.MAX_UPLOAD_BYTES || '10485760', 10) } });
  await fastify.register(require('@fastify/cookie'));
  await fastify.register(require('@fastify/cors'), {
    origin: process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(',') : ['http://localhost:5500','http://127.0.0.1:5500'],
    credentials: true,
  });
  await fastify.register(require('@fastify/rate-limit'), {
    max: 100,
    timeWindow: '1 minute',
  });

  fastify.addSchema({
    $id: 'error',
    type: 'object',
    properties: { error: { type: 'string' } },
  });

  await fastify.register(require('./routes/auth'),      { prefix: '/api/auth' });
  await fastify.register(require('./routes/documents'), { prefix: '/api/documents' });
  await fastify.register(require('./routes/assets'),    { prefix: '/api/assets' });
  await fastify.register(require('./routes/projects'),        { prefix: '/api/projects' });
  await fastify.register(require('./routes/project-authors'), { prefix: '/api/projects' });
  await fastify.register(require('./routes/export'),          { prefix: '/api/export' });
  await fastify.register(require('./routes/library'),         { prefix: '/api/library' });
  await fastify.register(require('./routes/assignments'),     { prefix: '/api/assignments' });
  await fastify.register(require('./routes/admin'),           { prefix: '/api/admin' });
  await fastify.register(require('./routes/calendar'),        { prefix: '/api/calendar' });

  fastify.get('/health', async () => ({ ok: true }));

  return fastify;
}

build().then(app => {
  app.listen({ port: parseInt(process.env.PORT || '3002', 10), host: '0.0.0.0' }, (err) => {
    if (err) { app.log.error(err); process.exit(1); }
  });
}).catch(err => {
  console.error(err);
  process.exit(1);
});
