import { existsSync, readdirSync, statSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, relative, sep } from 'node:path';
import { extractClient } from './node_modules/@roboto_/wotlk-viewer-server/dist/mpq/extractClient.js';

const [clientDir, outDir] = process.argv.slice(2);
if (!clientDir || !outDir) {
  console.error('Uso: node extract.mjs <carpeta-del-cliente> <carpeta-de-cache>');
  process.exit(2);
}

function collectClientFiles(directory, files) {
  for (const name of readdirSync(directory).sort()) {
    const fullPath = join(directory, name);
    const stat = statSync(fullPath);
    if (stat.isDirectory()) collectClientFiles(fullPath, files);
    else if (stat.isFile()) files.push([fullPath, stat.size]);
  }
}

function clientFingerprint(client) {
  const files = [['wow.exe', statSync(join(client, 'wow.exe')).size]];
  const data = join(client, 'Data');
  if (existsSync(data)) {
    const nested = [];
    collectClientFiles(data, nested);
    for (const [filePath, size] of nested) {
      files.push([relative(client, filePath).split(sep).join('/').toLowerCase(), size]);
    }
  }
  files.sort((left, right) => (left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : left[1] - right[1]));
  const hash = createHash('sha256');
  for (const [filePath, size] of files) hash.update(`${filePath}\t${size}\n`);
  return hash.digest('hex');
}

try {
  await mkdir(outDir, { recursive: true });
  let lastReport = 0;
  const result = await extractClient({
    clientDir,
    outDir,
    concurrency: 4,
    onProgress: (progress) => {
      const now = Date.now();
      if (now - lastReport > 4000 || progress.finished) {
        lastReport = now;
        console.log(`[forja-viewer] ${progress.index}/${progress.total} ${progress.archive} archivos=${progress.written} bytes=${progress.bytes}`);
      }
    },
  });
  await writeFile(join(outDir, '.forja-ready'), JSON.stringify({
    clientDir,
    locale: result.locale,
    archives: result.archives,
    written: result.written,
    bytes: result.bytes,
    clientFingerprint: clientFingerprint(clientDir),
    at: Date.now(),
  }));
  console.log(`[forja-viewer] extracción completada: ${result.written} archivos, ${result.bytes} bytes, locale ${result.locale}`);
} catch (error) {
  console.error('[forja-viewer] error de extracción:', error && error.stack ? error.stack : String(error));
  process.exit(1);
}
