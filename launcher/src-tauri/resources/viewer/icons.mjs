import { existsSync, mkdirSync, promises as fsp } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { parseBlp } from './node_modules/@roboto_/wotlk-viewer-core/dist/formats/blp.js';
import { MpqArchive } from './node_modules/@roboto_/wotlk-viewer-server/dist/mpq/Archive.js';
import { archiveChain } from './node_modules/@roboto_/wotlk-viewer-server/dist/mpq/chain.js';

/** Nombre seguro de icono: solo letras, dígitos y guion bajo. */
export function normalizeIconName(raw) {
  if (!raw) return null;
  let value = String(raw).trim().replace(/\\/g, '/');
  const slash = value.lastIndexOf('/');
  if (slash >= 0) value = value.slice(slash + 1);
  value = value.replace(/\.blp$/i, '').toLowerCase();
  return /^[a-z0-9_]{1,80}$/.test(value) ? value : null;
}

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) crc = crcTable[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typeAndData), 0);
  return Buffer.concat([length, typeAndData, crc]);
}

function encodePng(image) {
  const { width, height, data } = image;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (width * 4 + 1)] = 0;
    Buffer.from(data.buffer, data.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 6 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Devuelve un Buffer PNG para el icono pedido, extrayéndolo del cliente o de la caché. */
export async function createIconProvider(cacheDir) {
  const iconCache = join(cacheDir, 'icons');
  mkdirSync(iconCache, { recursive: true });
  const marker = existsSync(join(cacheDir, '.forja-ready'))
    ? JSON.parse(await fsp.readFile(join(cacheDir, '.forja-ready'), 'utf8'))
    : null;
  const clientDir = marker?.clientDir;
  const locale = marker?.locale || 'esMX';
  let chainPromise = null;
  const archiveCache = new Map();
  async function getArchive(path) {
    let promise = archiveCache.get(path);
    if (!promise) {
      promise = MpqArchive.open(path);
      archiveCache.set(path, promise);
      // Un fallo transitorio no debe envenenar la caché para siempre.
      promise.catch(() => archiveCache.delete(path));
    }
    return promise;
  }
  async function readBlp(name) {
    const cached = join(cacheDir, 'interface', 'icons', `${name}.blp`);
    if (existsSync(cached)) return fsp.readFile(cached);
    if (!clientDir || !existsSync(join(clientDir, 'Data'))) return null;
    try {
      if (!chainPromise) chainPromise = archiveChain(join(clientDir, 'Data'), locale);
      const chain = await chainPromise;
      for (const entry of chain) {
        try {
          const archive = await getArchive(entry.path);
          const candidates = [
            `interface\\icons\\${name}.blp`,
            `Interface\\Icons\\${name}.blp`,
            `interface/icons/${name}.blp`,
          ];
          if (entry.outDir) candidates.unshift(`${entry.outDir}\\interface\\icons\\${name}.blp`);
          for (const candidate of candidates) {
            const found = await archive.read(candidate).catch(() => null);
            if (found && found.length > 0) return found;
          }
        } catch {
          // Archivo no legible o no presente en este MPQ; probar el siguiente.
        }
      }
    } catch {
      return null;
    }
    return null;
  }
  const inflightIcons = new Map();
  const negativeIcons = new Set();
  async function iconPng(rawName) {
    const name = normalizeIconName(rawName);
    if (!name) return null;
    const pngPath = join(iconCache, `${name}.png`);
    if (existsSync(pngPath)) return fsp.readFile(pngPath);
    if (negativeIcons.has(name)) return null;
    if (inflightIcons.has(name)) return inflightIcons.get(name);
    const work = (async () => {
      const blp = await readBlp(name);
      if (!blp) {
        if (negativeIcons.size > 4000) negativeIcons.clear();
        negativeIcons.add(name);
        return null;
      }
      try {
        const image = parseBlp(blp.buffer.slice(blp.byteOffset, blp.byteOffset + blp.byteLength));
        const png = encodePng(image);
        await fsp.writeFile(pngPath, png);
        return png;
      } catch {
        if (negativeIcons.size > 4000) negativeIcons.clear();
        negativeIcons.add(name);
        return null;
      }
    })().finally(() => inflightIcons.delete(name));
    inflightIcons.set(name, work);
    return work;
  }
  let displayPromise = null;
  async function displayIcons() {
    if (displayPromise) return displayPromise;
    displayPromise = (async () => {
      const map = new Map();
      if (!clientDir || !existsSync(join(clientDir, 'Data'))) return map;
      try {
        const chain = await archiveChain(join(clientDir, 'Data'), locale);
        for (const entry of chain) {
          try {
            const archive = await getArchive(entry.path);
            const buf = await archive.read('DBFilesClient\\ItemDisplayInfo.dbc').catch(() => null);
            if (!buf || buf.length < 20 || buf.toString('ascii', 0, 4) !== 'WDBC') continue;
            const records = buf.readUInt32LE(4);
            const fields = buf.readUInt32LE(8);
            const stringSize = buf.readUInt32LE(16);
            if (fields <= 5 || records === 0) continue;
            const strings = 20 + records * fields * 4;
            for (let i = 0; i < records; i += 1) {
              const id = buf.readUInt32LE(20 + (i * fields) * 4);
              const offset = buf.readUInt32LE(20 + (i * fields + 5) * 4);
              if (offset >= stringSize) continue;
              const end = buf.indexOf(0, strings + offset);
              const value = buf.toString('latin1', strings + offset, end < 0 ? strings + stringSize : end);
              if (value) map.set(id, value);
            }
            break;
          } catch { /* probar siguiente archivo del cliente */ }
        }
      } catch { /* sin DBC: se usará el respaldo visual del launcher */ }
      return map;
    })();
    return displayPromise;
  }
  iconPng.byDisplayId = async (displayId) => {
    const id = Number(displayId);
    if (!Number.isInteger(id) || id <= 0) return null;
    const icons = await displayIcons();
    const name = icons.get(id);
    return name ? iconPng(name) : null;
  };
  return iconPng;
}
