import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { extractClient } from './node_modules/@roboto_/wotlk-viewer-server/dist/mpq/extractClient.js';

const [clientDir, outDir] = process.argv.slice(2);
if (!clientDir || !outDir) {
  console.error('Uso: node extract.mjs <carpeta-del-cliente> <carpeta-de-cache>');
  process.exit(2);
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
    at: Date.now(),
  }));
  console.log(`[forja-viewer] extracción completada: ${result.written} archivos, ${result.bytes} bytes, locale ${result.locale}`);
} catch (error) {
  console.error('[forja-viewer] error de extracción:', error && error.stack ? error.stack : String(error));
  process.exit(1);
}
