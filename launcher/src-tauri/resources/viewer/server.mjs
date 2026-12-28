import http from 'node:http';
import { createHash } from 'node:crypto';
import { createMpqSource } from './mpqSource.mjs';
import { createIconProvider } from './icons.mjs';

const [cacheDir, portText] = process.argv.slice(2);
const port = Number(portText || 17893);
if (!cacheDir) {
  console.error('Uso: node server.mjs <carpeta-de-cache> [puerto]');
  process.exit(2);
}

function jsonResponse(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
  res.end(JSON.stringify(body));
}

try {
  const source = await createMpqSource(cacheDir);
  const iconPng = await createIconProvider(cacheDir);

  const server = http.createServer((request, response) => {
    const url = new URL(request.url || '/', 'http://127.0.0.1');
    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      return jsonResponse(response, 400, { error: 'malformed url' });
    }

    if (pathname.startsWith('/icons/')) {
      void (async () => {
        const raw = pathname.slice('/icons/'.length).replace(/\.png$/i, '');
        try {
          const png = /^display\/[0-9]{1,10}$/.test(raw)
            ? await iconPng.byDisplayId(raw.slice('display/'.length))
            : /^[a-zA-Z0-9_]{1,80}$/.test(raw) ? await iconPng(raw) : null;
          if (png) {
            response.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': png.length, 'Cache-Control': 'public, max-age=86400', 'Access-Control-Allow-Origin': '*' });
            response.end(png);
          } else {
            jsonResponse(response, 404, { error: 'icono no encontrado' });
          }
        } catch {
          jsonResponse(response, 500, { error: 'icono no disponible' });
        }
      })();
      return;
    }

    if (pathname.startsWith('/data/')) {
      void (async () => {
        const rawPath = pathname.slice('/data/'.length);
        const data = await source.read(rawPath);
        if (url.searchParams.has('exists')) {
          response.writeHead(data ? 200 : 204, { 'Access-Control-Allow-Origin': '*' });
          return response.end();
        }
        if (!data) return jsonResponse(response, 404, { error: 'not found' });
        const etag = `"${createHash('sha1').update(data).digest('hex').slice(0, 20)}-${data.length.toString(36)}"`;
        const headers = {
          'Content-Type': 'application/octet-stream',
          'Cache-Control': 'no-cache',
          ETag: etag,
          'Access-Control-Allow-Origin': '*',
        };
        if (request.headers['if-none-match'] === etag) {
          response.writeHead(304, headers);
          return response.end();
        }
        response.writeHead(200, { ...headers, 'Content-Length': data.length });
        if (request.method === 'HEAD') return response.end();
        response.end(data);
      })().catch((error) => {
        jsonResponse(response, 500, { error: error && error.message ? error.message : String(error) });
      });
      return;
    }

    jsonResponse(response, 404, { error: 'not found' });
  });

  server.on('error', (error) => {
    console.error('[forja-viewer] error de servidor:', error.message);
    process.exit(1);
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`FORJA_VIEWER_SERVER_READY http://127.0.0.1:${port}`);
  });
  const shutdown = () => {
    server.close(() => {
      void source.close().finally(() => process.exit(0));
    });
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
} catch (error) {
  console.error('[forja-viewer] no se pudo iniciar el servidor local:', error && error.stack ? error.stack : String(error));
  process.exit(1);
}
