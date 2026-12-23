#!/usr/bin/env node
/**
 * Publicador de releases para Forja del Reino.
 *
 * Uso:
 *   node tools/forja-publish.mjs game --source "C:\Juegos\WoW 3.3.5a" --version 1.0.0 --notes "Cliente base"
 *   node tools/forja-publish.mjs patch --source "C:\Juegos\parche-1.0.1" --version 1.0.1 --base-version 1.0.0
 *
 * Opciones: --profile (por defecto wow-wotlk-3.3.5a), --delete "ruta/a/borrar,otra/ruta", --api, --token.
 * El token también se puede pasar en las variables FORJA_ADMIN_TOKEN y la API en FORJA_API_URL.
 */
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { Readable } from "node:stream";

const DEFAULT_API = "https://coolify.weepluz.online/launcher-api";
const DEFAULT_PROFILE = "wow-wotlk-3.3.5a";
const SKIP_NAMES = new Set([".forja-state.json", ".forja-download", ".forja-tmp"]);

function fail(message) {
  console.error(`Error: ${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  const flags = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    const next = argv[index + 1];
    if (next === undefined || next.startsWith("--")) {
      flags[key] = true;
    } else {
      flags[key] = next;
      index += 1;
    }
  }
  return flags;
}

function humanBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(unit === 0 ? 0 : 2)} ${units[unit]}`;
}

function extensionOf(filePath) {
  const base = path.basename(filePath);
  if (base.toLowerCase() === "wow.exe") return "exe";
  const ext = path.extname(base).replace(".", "");
  return ext ? ext.toLowerCase() : "bin";
}

async function walkDirectory(root) {
  const files = [];
  async function walk(current) {
    const entries = await fsp.readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      if (SKIP_NAMES.has(entry.name) || entry.name.startsWith(".forja-backup-")) continue;
      const absolute = path.join(current, entry.name);
      if (entry.isSymbolicLink()) {
        console.warn(`Aviso: se omite el enlace simbólico ${path.relative(root, absolute)}`);
        continue;
      }
      if (entry.isDirectory()) {
        await walk(absolute);
      } else if (entry.isFile()) {
        const stat = await fsp.stat(absolute);
        files.push({ absolute, relative: path.relative(root, absolute).split(path.sep).join("/"), size: stat.size });
      }
    }
  }
  await walk(root);
  files.sort((left, right) => left.relative.localeCompare(right.relative));
  return files;
}

async function hashFile(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(filePath);
    stream.on("error", reject);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

async function readError(response, context) {
  const text = await response.text().catch(() => "");
  let detail = text;
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed.error === "string") detail = parsed.error;
  } catch {
    // La respuesta no era JSON.
  }
  return `${context}: HTTP ${response.status}${detail ? ` — ${detail.slice(0, 400)}` : ""}`;
}

async function isStored(api, sha256) {
  const response = await fetch(`${api}/api/v1/files/${sha256}`, { method: "HEAD" });
  if (response.status === 200) return true;
  if (response.status === 404) return false;
  throw new Error(await readError(response, `No se pudo comprobar el archivo ${sha256.slice(0, 12)}`));
}

async function uploadFile(api, token, file, sha256) {
  if (file.size === 0) {
    const response = await fetch(`${api}/api/v1/admin/files/${sha256}`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/octet-stream", "Content-Length": "0" },
      body: "",
    });
    if (!response.ok) throw new Error(await readError(response, `No se pudo subir ${file.relative}`));
    return response.json();
  }
  // Bloques pequeños: cada petición termina dentro del timeout del proxy.
  const CHUNK_SIZE = 8 * 1024 * 1024;
  const handle = await fsp.open(file.absolute, "r");
  try {
    for (let offset = 0; offset < file.size; offset += CHUNK_SIZE) {
      const length = Math.min(CHUNK_SIZE, file.size - offset);
      const buffer = Buffer.allocUnsafe(length);
      const { bytesRead } = await handle.read(buffer, 0, length, offset);
      if (bytesRead !== length) throw new Error(`No se pudo leer ${file.relative} en offset ${offset}.`);
      let lastError = null;
      let completed = null;
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        try {
          const response = await fetch(`${api}/api/v1/admin/files/${sha256}/chunk?offset=${offset}&total=${file.size}`, {
            method: "PUT",
            headers: {
              Authorization: `Bearer ${token}`,
              "Content-Type": "application/octet-stream",
              "Content-Length": String(length),
            },
            body: buffer,
          });
          if (!response.ok) {
            const error = new Error(await readError(response, `No se pudo subir ${file.relative} (bloque ${offset})`));
            if (response.status >= 500 && attempt < 3) {
              lastError = error;
              await new Promise((resolve) => setTimeout(resolve, attempt * 1500));
              continue;
            }
            throw error;
          }
          completed = await response.json();
          lastError = null;
          break;
        } catch (error) {
          lastError = error;
          if (attempt >= 3) throw error;
          await new Promise((resolve) => setTimeout(resolve, attempt * 1500));
        }
      }
      if (lastError) throw lastError;
      if (completed?.complete) return completed;
    }
  } finally {
    await handle.close();
  }
  throw new Error(`La subida de ${file.relative} terminó sin confirmación del servidor.`);
}
async function main() {
  const [command, ...rest] = process.argv.slice(2);
  if (command !== "game" && command !== "patch") {
    fail("Indica 'game' o 'patch'. Ejemplo: node tools/forja-publish.mjs game --source \"C:\\Juegos\\WoW 3.3.5a\" --version 1.0.0");
  }
  const flags = parseArgs(rest);
  const source = flags.source;
  const version = flags.version;
  if (!source || !version) fail("Faltan --source y --version.");
  if (typeof source !== "string" || typeof version !== "string") fail("--source y --version deben tener valor.");
  const profile = flags.profile || DEFAULT_PROFILE;
  if (typeof profile !== "string") fail("--profile debe tener valor.");
  const baseVersion = typeof flags["base-version"] === "string" ? flags["base-version"] : null;
  if (command === "patch" && !baseVersion) fail("Un parche necesita --base-version (la versión instalada sobre la que se aplica).");
  const notes = typeof flags.notes === "string" ? flags.notes : null;
  const api = (typeof flags.api === "string" ? flags.api : process.env.FORJA_API_URL || DEFAULT_API).replace(/\/+$/, "");
  const token = (typeof flags.token === "string" ? flags.token : process.env.FORJA_ADMIN_TOKEN) || "";
  if (!token) fail("Falta el token de administración: usa --token o la variable FORJA_ADMIN_TOKEN.");
  const absoluteSource = path.resolve(source);
  const stat = await fsp.stat(absoluteSource).catch(() => null);
  if (!stat || !stat.isDirectory()) fail(`La carpeta de origen no existe o no es un directorio: ${absoluteSource}`);

  const deletePaths = typeof flags.delete === "string"
    ? flags.delete.split(",").map((item) => item.trim()).filter(Boolean)
    : [];
  if (command === "game" && deletePaths.length > 0) fail("--delete solo se aplica a parches.");

  console.log(`Forja Publisher → ${api}`);
  console.log(`Origen: ${absoluteSource}`);
  console.log(`Perfil: ${profile} · ${command} ${version}${baseVersion ? ` (base ${baseVersion})` : ""}`);

  const files = await walkDirectory(absoluteSource);
  if (files.length === 0) fail("No se encontraron archivos para publicar.");
  const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
  console.log(`Escaneando ${files.length} archivos (${humanBytes(totalBytes)})…`);

  const hashes = new Map();
  const manifestFiles = [];
  for (let index = 0; index < files.length; index += 1) {
    const file = files[index];
    const sha256 = await hashFile(file.absolute);
    hashes.set(file.absolute, sha256);
    manifestFiles.push({ path: file.relative, sha256, size: file.size });
    if (files.length >= 20 && (index + 1) % Math.max(1, Math.floor(files.length / 10)) === 0) {
      console.log(`  hash ${index + 1}/${files.length}`);
    }
  }

  const uniqueBySha = new Map();
  for (const file of files) {
    const sha256 = hashes.get(file.absolute);
    if (!uniqueBySha.has(sha256)) uniqueBySha.set(sha256, file);
  }
  let uploaded = 0;
  let reused = 0;
  let uploadedBytes = 0;
  let index = 0;
  for (const [sha256, file] of uniqueBySha) {
    index += 1;
    if (await isStored(api, sha256)) {
      reused += 1;
      console.log(`  [${index}/${uniqueBySha.size}] ya existe ${file.relative}`);
      continue;
    }
    process.stdout.write(`  [${index}/${uniqueBySha.size}] subiendo ${file.relative} (${humanBytes(file.size)})… `);
    await uploadFile(api, token, file, sha256);
    uploaded += 1;
    uploadedBytes += file.size;
    console.log("ok");
  }
  console.log(`Subida terminada: ${uploaded} archivos nuevos (${humanBytes(uploadedBytes)}), ${reused} ya estaban en el servidor.`);

  const manifest = {
    schemaVersion: 1,
    kind: command,
    profile,
    version,
    baseVersion: command === "patch" ? baseVersion : null,
    notes,
    files: manifestFiles,
    delete: deletePaths,
  };
  const response = await fetch(`${api}/api/v1/admin/releases`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(manifest),
  });
  if (!response.ok) throw new Error(await readError(response, "No se pudo publicar el manifiesto"));
  const published = await response.json();
  console.log(`Publicado: ${published.kind} ${published.profile} v${published.version} · ${published.files.length} archivos · ${totalBytes} bytes`);
  console.log(`Los jugadores ya pueden descargarlo desde el launcher (${api}).`);
}

main().catch((error) => {
  console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
