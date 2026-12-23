import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const launcherRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const destination = path.join(
  launcherRoot,
  "src-tauri",
  "resources",
  "viewer",
  process.platform === "win32" ? "node.exe" : "node",
);
fs.mkdirSync(path.dirname(destination), { recursive: true });
fs.copyFileSync(process.execPath, destination);
console.log(`Node ${process.version} incluido en ${destination}`);
