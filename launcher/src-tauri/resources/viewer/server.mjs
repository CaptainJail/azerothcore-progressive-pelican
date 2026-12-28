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

// Solo el launcher (Tauri en producción y Vite en desarrollo) puede leer este servidor local.
const ALLOWED_ORIGIN = /^(?:tauri:\/\/localhost|https?:\/\/(?:tauri\.localhost|localhost|127\.0\.0\.1)(?::\d+)?)$/i;
const MAX_DATA_CACHE_BYTES = 48 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 64 * 1024 * 1024;
const DATA_MAX_AGE_SECONDS = 600;

function requestHeaders(request) {
  const host = String(request.headers.host || '').toLowerCase();
  const allowedHosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  if (!allowedHosts.includes(host)) return null;
  const origin = request.headers.origin;
  if (origin && !ALLOWED_ORIGIN.test(origin)) return null;
  const headers = { Vary: 'Origin' };
  if (origin) headers['Access-Control-Allow-Origin'] = origin;
  return headers;
}

function jsonResponse(res, status, body, extraHeaders = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extraHeaders });
  res.end(JSON.stringify(body));
}

try {
  const source = await createMpqSource(cacheDir);
  const iconPng = await createIconProvider(cacheDir);

  // Caché en memoria de archivos /data con ETag ya calculado (antes se releía y hasheaba en cada petición).
  const dataCache = new Map();
  let dataCacheBytes = 0;
  async function loadDataEntry(rawPath) {
    const cached = dataCache.get(rawPath);
    if (cached) {
      dataCache.delete(rawPath);
      dataCache.set(rawPath, cached);
      return cached;
    }
    const data = await source.read(rawPath);
    if (!data) return null;
    if (data.length > MAX_RESPONSE_BYTES) return { tooLarge: true };
    const etag = `"${createHash('sha1').update(data).digest('hex').slice(0, 20)}-${data.length.toString(36)}"`;
    const entry = { data, etag };
    dataCache.set(rawPath, entry);
    dataCacheBytes += data.length;
    while (dataCacheBytes > MAX_DATA_CACHE_BYTES && dataCache.size > 1) {
      const oldestKey = dataCache.keys().next().value;
      const oldest = dataCache.get(oldestKey);
      dataCache.delete(oldestKey);
      dataCacheBytes -= oldest.data.length;
    }
    return entry;
  }

  const server = http.createServer((request, response) => {
    let cors;
    try {
      cors = requestHeaders(request);
    } catch {
      cors = null;
    }
    if (!cors) {
      jsonResponse(response, 403, { error: 'origen no permitido' });
      return;
    }
    if (request.method === 'OPTIONS') {
      response.writeHead(204, {
        ...cors,
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
        'Access-Control-Allow-Headers': 'If-None-Match, Cache-Control',
        'Access-Control-Max-Age': '600',
      });
      response.end();
      return;
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      jsonResponse(response, 405, { error: 'método no permitido' }, { ...cors, Allow: 'GET, HEAD, OPTIONS' });
      return;
    }

    const url = new URL(request.url || '/', 'http://127.0.0.1');
    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      jsonResponse(response, 400, { error: 'url malformada' }, cors);
      return;
    }

    if (pathname.startsWith('/icons/')) {
      void (async () => {
        const raw = pathname.slice('/icons/'.length).replace(/\.png$/i, '');
        try {
          const png = /^display\/[0-9]{1,10}$/.test(raw)
            ? await iconPng.byDisplayId(raw.slice('display/'.length))
            : /^[a-zA-Z0-9_]{1,80}$/.test(raw) ? await iconPng(raw) : null;
          if (png) {
            response.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': png.length, 'Cache-Control': 'private, max-age=86400', ...cors });
            response.end(request.method === 'HEAD' ? undefined : png);
          } else {
            jsonResponse(response, 404, { error: 'icono no encontrado' }, cors);
          }
        } catch (error) {
          console.error('[forja-viewer] error de icono:', error && error.message ? error.message : error);
          jsonResponse(response, 500, { error: 'icono no disponible' }, cors);
        }
      })();
      return;
    }

    if (pathname.startsWith('/data/')) {
      void (async () => {
        try {
          const rawPath = pathname.slice('/data/'.length);
          if (url.searchParams.has('exists')) {
            const exists = Boolean(await source.read(rawPath));
            response.writeHead(exists ? 200 : 204, { ...cors, 'Cache-Control': 'no-store' });
            response.end();
            return;
          }
          const entry = await loadDataEntry(rawPath);
          if (!entry) {
            jsonResponse(response, 404, { error: 'not found' }, cors);
            return;
          }
          if (entry.tooLarge) {
            jsonResponse(response, 413, { error: 'archivo demasiado grande' }, cors);
            return;
          }
          const headers = {
            ...cors,
            'Content-Type': 'application/octet-stream',
            'Cache-Control': `private, max-age=${DATA_MAX_AGE_SECONDS}`,
            ETag: entry.etag,
          };
          if (request.headers['if-none-match'] === entry.etag) {
            response.writeHead(304, headers);
            response.end();
            return;
          }
          response.writeHead(200, { ...headers, 'Content-Length': entry.data.length });
          if (request.method === 'HEAD') {
            response.end();
            return;
          }
          response.end(entry.data);
        } catch (error) {
          // El detalle queda en el log del visor; al cliente solo va un mensaje genérico.
          console.error('[forja-viewer] error leyendo datos:', error && error.message ? error.message : error);
          jsonResponse(response, 500, { error: 'error interno del visor' }, cors);
        }
      })();
      return;
    }

    jsonResponse(response, 404, { error: 'not found' }, cors);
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
