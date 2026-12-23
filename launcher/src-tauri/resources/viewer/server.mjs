import http from 'node:http';
import { createMiddleware } from './node_modules/@roboto_/wotlk-viewer-server/dist/index.js';

const [clientDir, portText] = process.argv.slice(2);
const port = Number(portText || 17893);
if (!clientDir) {
  console.error('Uso: node server.mjs <carpeta-extraida> <puerto>');
  process.exit(2);
}

try {
  const middleware = await createMiddleware({ clientDir });
  const server = http.createServer((request, response) => middleware(request, response));
  server.on('error', (error) => {
    console.error('[forja-viewer] error de servidor:', error.message);
    process.exit(1);
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`FORJA_VIEWER_SERVER_READY http://127.0.0.1:${port}`);
  });
  const shutdown = () => server.close(() => process.exit(0));
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
} catch (error) {
  console.error('[forja-viewer] no se pudo iniciar el servidor local:', error && error.stack ? error.stack : String(error));
  process.exit(1);
}
