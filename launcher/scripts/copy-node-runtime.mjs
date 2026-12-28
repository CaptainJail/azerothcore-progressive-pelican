import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Runtime Node fijado para el sidecar del visor: no se copia cualquier versión del sistema.
const REQUIRED_MAJOR = "26";
const launcherRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const destination = path.join(
  launcherRoot,
  "src-tauri",
  "resources",
  "viewer",
  process.platform === "win32" ? "node.exe" : "node",
);

const major = process.versions.node.split(".")[0];
if (major !== REQUIRED_MAJOR) {
  console.error(`Se requiere Node ${REQUIRED_MAJOR}.x para el sidecar; versión actual: ${process.version}.`);
  process.exit(1);
}

if (fs.existsSync(destination)) {
  try {
    const current = execFileSync(destination, ["--version"], { encoding: "utf8" }).trim();
    if (current === `v${process.versions.node}`) {
      console.log(`Node ${current} ya incluido en ${destination}`);
      process.exit(0);
    }
  } catch {
    // El binario existente no se puede ejecutar: se reemplaza abajo.
  }
}

fs.mkdirSync(path.dirname(destination), { recursive: true });
fs.copyFileSync(process.execPath, destination);
try {
  const copied = execFileSync(destination, ["--version"], { encoding: "utf8" }).trim();
  if (copied !== `v${process.versions.node}`) throw new Error(`versión inesperada ${copied}`);
} catch (error) {
  console.error(`No se pudo verificar el Node copiado en ${destination}: ${error instanceof Error ? error.message : error}`);
  process.exit(1);
}
console.log(`Node ${process.version} incluido en ${destination}`);
