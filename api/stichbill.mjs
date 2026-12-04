import { createApp } from '../apps/api/dist/app.js';
import { readProductionConfig } from '../apps/api/dist/config.js';

let server;

async function start() {
  const { app } = await createApp(readProductionConfig(), { logger: false, verifyDatabase: true });
  try {
    await app.init();
    const fastify = app.getHttpAdapter().getInstance();
    await fastify.ready();
    return fastify;
  } catch (error) {
    await app.close();
    throw error;
  }
}

export default async function handler(request, response) {
  const url = new URL(request.url, 'http://localhost');
  // Vercel also adds the rewrite's named capture to the query string.
  const route = url.searchParams.get('stichbillRoute');
  if (url.pathname === '/api/stichbill' && route) url.pathname = `/api/v1/${route}`;
  url.searchParams.delete('stichbillRoute');
  request.url = url.pathname + url.search;

  server ??= start().catch(error => {
    server = undefined;
    throw error;
  });
  try {
    const fastify = await server;
    fastify.routing(request, response);
  } catch (error) {
    const detail = error instanceof Error && error.message.startsWith('Unsafe database configuration')
      ? error.message
      : 'Check production database connectivity and configuration.';
    console.error('Stichbill API unavailable.', detail);
    response.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify({ message: 'Service unavailable.' }));
  }
}
