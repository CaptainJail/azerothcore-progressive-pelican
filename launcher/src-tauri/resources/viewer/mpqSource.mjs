import { existsSync, mkdirSync, promises as fsp, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { archiveChain } from './node_modules/@roboto_/wotlk-viewer-server/dist/mpq/chain.js';
import { MpqArchive, UnsupportedCompression } from './node_modules/@roboto_/wotlk-viewer-server/dist/mpq/Archive.js';

const MAX_CACHE_BYTES = Math.max(0, Number(process.env.FORJA_VIEWER_CACHE_MB || 256)) * 1024 * 1024;
const MAX_FILE_BYTES = 32 * 1024 * 1024;
const NEGATIVE_LIMIT = 2000;

function normalizeClientPath(raw) {
  if (typeof raw !== 'string') return null;
  const value = raw.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!value) return null;
  const parts = value.split('/').filter(Boolean);
  if (parts.length === 0) return null;
  for (const part of parts) {
    if (part === '.' || part === '..' || /^[a-zA-Z]:$/.test(part) || part.includes('\0')) return null;
  }
  return parts.join('/');
}

async function detectLocale(dataDir) {
  const names = await fsp.readdir(dataDir).catch(() => []);
  for (const name of names.filter((value) => /^[a-z]{4}$/i.test(value)).sort()) {
    const inside = await fsp.readdir(join(dataDir, name)).catch(() => []);
    if (inside.some((value) => value.toLowerCase() === `locale-${name.toLowerCase()}.mpq`)) return name;
  }
  return 'esMX';
}

/**
 * Fuente de archivos bajo demanda para el visor: lee del cliente MPQ solo lo que pide
 * el navegador y guarda una caché LRU acotada. No descomprime el cliente completo.
 */
export async function createMpqSource(cacheDir) {
  const lazyDir = join(cacheDir, 'lazy-cache');
  mkdirSync(lazyDir, { recursive: true });
  const marker = JSON.parse(await fsp.readFile(join(cacheDir, '.forja-ready'), 'utf8'));
  if (!marker?.clientDir) throw new Error('El marcador del visor no contiene clientDir.');
  const dataDir = join(marker.clientDir, 'Data');
  if (!existsSync(dataDir)) throw new Error(`No se encontró la carpeta Data del cliente: ${dataDir}`);
  const locale = marker.locale || await detectLocale(dataDir);
  const chain = await archiveChain(dataDir, locale);
  if (chain.length === 0) throw new Error(`No hay archivos MPQ en ${dataDir}`);

  const archivePromises = new Map();
  const inFlight = new Map();
  const negative = new Set();
  let cacheBytes = 0;
  let writesSincePrune = 0;
  let pruneRunning = false;

  function cacheKey(clientPath) {
    return createHash('sha256').update(clientPath.toLowerCase()).digest('hex') + '.bin';
  }
  function cacheFilePath(clientPath) {
    return join(lazyDir, cacheKey(clientPath));
  }

  async function pruneCache() {
    if (pruneRunning || MAX_CACHE_BYTES <= 0) return;
    pruneRunning = true;
    try {
      const entries = [];
      let total = 0;
      const walk = async (dir) => {
        const items = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
        for (const item of items) {
          const full = join(dir, item.name);
          if (item.isDirectory()) await walk(full);
          else if (item.isFile()) {
            const stat = await fsp.stat(full).catch(() => null);
            if (stat) {
              total += stat.size;
              entries.push({ full, size: stat.size, mtime: stat.mtimeMs });
            }
          }
        }
      };
      await walk(lazyDir);
      cacheBytes = total;
      if (total <= MAX_CACHE_BYTES) return;
      entries.sort((a, b) => a.mtime - b.mtime);
      let remaining = total;
      const target = Math.floor(MAX_CACHE_BYTES * 0.88);
      for (const entry of entries) {
        if (remaining <= target) break;
        await fsp.unlink(entry.full).catch(() => undefined);
        remaining -= entry.size;
      }
      cacheBytes = Math.max(0, remaining);
    } finally {
      pruneRunning = false;
    }
  }

  async function readDiskCache(clientPath) {
    const file = cacheFilePath(clientPath);
    try {
      const data = await fsp.readFile(file);
      if (data.length === 0 || data.length > MAX_FILE_BYTES) return null;
      const now = new Date();
      await fsp.utimes(file, now, now).catch(() => undefined);
      return data;
    } catch {
      return null;
    }
  }

  async function writeDiskCache(clientPath, data) {
    if (MAX_CACHE_BYTES <= 0 || data.length > MAX_FILE_BYTES) return;
    if (data.length > MAX_CACHE_BYTES) return;
    const file = cacheFilePath(clientPath);
    try {
      // Escritura atómica: un corte a mitad no deja un .bin truncado que luego se serviría como válido.
      const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
      await fsp.writeFile(temporary, data);
      try {
        await fsp.rename(temporary, file);
      } catch (renameError) {
        await fsp.unlink(temporary).catch(() => undefined);
        throw renameError;
      }
      cacheBytes += data.length;
      writesSincePrune += 1;
      if (cacheBytes > MAX_CACHE_BYTES || writesSincePrune >= 64) {
        writesSincePrune = 0;
        void pruneCache();
      }
    } catch {
      // Caché opcional: si falla, se sirve directo desde MPQ.
    }
  }

  async function getArchive(path) {
    let promise = archivePromises.get(path);
    if (!promise) {
      promise = MpqArchive.open(path);
      archivePromises.set(path, promise);
      promise.catch(() => archivePromises.delete(path));
    }
    return promise;
  }

  async function readFromArchives(clientPath) {
    for (const entry of chain) {
      try {
        const archive = await getArchive(entry.path);
        const data = await archive.read(clientPath);
        if (data !== null) return data;
      } catch (error) {
        if (error instanceof UnsupportedCompression) continue;
        // MPQ ausente o corrupto: probar el siguiente de la cadena.
      }
    }
    return null;
  }

  async function read(rawPath) {
    const clientPath = normalizeClientPath(rawPath);
    if (!clientPath) return null;
    const key = clientPath.toLowerCase();
    if (inFlight.has(key)) return inFlight.get(key);
    const work = (async () => {
      const cached = await readDiskCache(clientPath);
      if (cached !== null) return cached;
      if (negative.has(key)) return null;
      const data = await readFromArchives(clientPath);
      if (data === null) {
        if (negative.size >= NEGATIVE_LIMIT) negative.clear();
        negative.add(key);
        return null;
      }
      await writeDiskCache(clientPath, data);
      return data;
    })();
    inFlight.set(key, work);
    try {
      return await work;
    } finally {
      inFlight.delete(key);
    }
  }

  async function close() {
    const pending = Array.from(archivePromises.values());
    archivePromises.clear();
    await Promise.all(pending.map(async (promise) => {
      try {
        const archive = await promise;
        await archive.close().catch(() => undefined);
      } catch {
        // Archivo que nunca abrió.
      }
    }));
  }

  void pruneCache();
  console.log(`[forja-viewer] fuente MPQ lista: locale=${locale} archivos=${chain.length} cacheMB=${Math.round(MAX_CACHE_BYTES / (1024 * 1024))}`);
  return { read, close, locale, archiveCount: chain.length };
}
