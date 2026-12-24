import http from 'node:http';
import { createMiddleware } from './node_modules/@roboto_/wotlk-viewer-server/dist/index.js';
import { createIconProvider } from './icons.mjs';

const [clientDir, portText] = process.argv.slice(2);
const port = Number(portText || 17893);
if (!clientDir) {
  console.error('Uso: node server.mjs <carpeta-extraida> <puerto>');
  process.exit(2);
}

try {
  const middleware = await createMiddleware({ clientDir });
  const iconPng = await createIconProvider(clientDir);
  const server = http.createServer(async (request, response) => {
    const pathname = new URL(request.url || '/', 'http://127.0.0.1').pathname;
    if (pathname.startsWith('/icons/')) {
      const raw = decodeURIComponent(pathname.slice('/icons/'.length)).replace(/\.png$/i, '');
      try {
        const png = /^display\\/[0-9]{1,10}$/.test(raw)
          ? await iconPng.byDisplayId(raw.slice('display/'.length))
          : /^[a-zA-Z0-9_]{1,80}$/.test(raw) ? await iconPng(raw) : null;
        if (png) {
          response.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': png.length, 'Cache-Control': 'public, max-age=86400', 'Access-Control-Allow-Origin': '*' });
          response.end(png);
        } else {
          response.writeHead(404, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
          response.end('{"error":"icono no encontrado"}');
        }
      } catch {
        response.writeHead(500, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        response.end('{"error":"icono no disponible"}');
      }
      return;
    }
    middleware(request, response);
  });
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
