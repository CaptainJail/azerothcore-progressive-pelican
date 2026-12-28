// E2E de Inicio y Cuenta: sesión en keyring simulado, apariencia incompleta tolerada y logout por 401.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
if (!fs.existsSync(path.join(dist, "index.html"))) throw new Error("Ejecuta npm run build antes del E2E.");
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".woff": "font/woff", ".mp4": "video/mp4", ".png": "image/png", ".svg": "image/svg+xml", ".json": "application/json" };

let denyShop = false;
let appearanceCalls = 0;
const characters = [
  { guid: 90002, name: "Vendible", level: 80, race: 1, class: 1, online: false, money: 5000000, xp: 0, xpIntoLevel: 0, xpForNextLevel: 1 },
  { guid: 90003, name: "Veldora", level: 42, race: 10, class: 8, online: true, money: 123456, xp: 0, xpIntoLevel: 20000, xpForNextLevel: 50000 },
];

function json(res, status, value) {
  res.writeHead(status, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" });
  res.end(JSON.stringify(value));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  const p = url.pathname;
  if (!p.startsWith("/api/")) {
    const relative = p === "/" ? "index.html" : p.replace(/^\/+/, "");
    const file = path.resolve(dist, relative);
    if (!file.startsWith(dist + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res); return;
  }
  if (req.headers.authorization !== "Bearer e2e-token") return json(res, 401, { error: "sesión simulada ausente" });
  if (p === "/api/v1/health") return json(res, 200, { ok: true, service: "launcher-api", version: "e2e", game: "WoLK", realm: "Staging" });
  if (p === "/api/v1/characters") return json(res, 200, characters);
  const appearance = p.match(/^\/api\/v1\/characters\/(\d+)\/appearance$/);
  if (appearance) {
    appearanceCalls += 1;
    // Simula una respuesta incompleta de la API: el launcher debe normalizarla sin romper la app.
    return json(res, 200, {});
  }
  if (p === "/api/v1/account/permissions") return json(res, 200, { isAdmin: false, totpEnrolled: false, minGmlevel: 0 });
  if (p === "/api/v1/economy/wallet") return json(res, 200, { name: "FOC", balance: 500, reserved: 10, enabled: true, iconUrl: null });
  if (p === "/api/v1/friends") return json(res, 200, []);
  if (p === "/api/v1/shop/catalog") return denyShop ? json(res, 401, { error: "Sesión caducada." }) : json(res, 200, { items: [], categories: [], character: null, shopEnabled: true, bridgeOnline: true, focEnabled: true, focName: "FOC", focBuyRateCopper: 0 });
  if (p === "/api/v1/shop/orders") return json(res, 200, []);
  if (p === "/api/v1/auction-house") return json(res, 200, { now: Math.floor(Date.now() / 1000), items: [], readOnly: false });
  if (p === "/api/v1/market/status") return json(res, 200, { writeEnabled: true, accountAllowed: true, canTrade: true });
  if (p === "/api/v1/character-market/status") return json(res, 200, { enabled: false, accountAllowed: false, economyEnabled: false, canTrade: false, commissionBps: 500, minPriceFocCenti: 100, maxPriceFocCenti: 100000 });
  return json(res, 200, {});
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: process.env.BRAVE_PATH || "C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe", headless: true, args: ["--no-sandbox", "--disable-gpu"] });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const page = await context.newPage();
const pageErrors = [];
page.on("pageerror", (error) => pageErrors.push(String(error)));
await page.addInitScript(({ base, expiresAt, characters }) => {
  localStorage.setItem("forja.apiUrl", base);
  localStorage.setItem("forja.friendsOpen", "0");
  localStorage.setItem("forja.gamePath", "C:\\Games\\World of Warcraft");
  // Sesión nueva: el token NO está en localStorage; vive en el almacén seguro simulado.
  localStorage.setItem("forja.session", JSON.stringify({ token: "", expiresAt, account: { id: 7, username: "e2e_internal", expansion: 2, email: null } }));
  localStorage.setItem("forja.selectedCharacter.7", "90003");
  window.__secureToken = "e2e-token";
  let callbackId = 1;
  window.__TAURI_INTERNALS__ = {
    transformCallback: () => callbackId++,
    invoke: async (command, args = {}) => {
      if (command === "api_health") return { ok: true, service: "launcher-api", version: "e2e", game: "WoLK", realm: "Staging" };
      if (command === "check_realm") return { auth: true, world: true, host: args.host || "127.0.0.1" };
      if (command === "list_characters") return characters;
      if (command === "game_status") return { installed: true, executable: "Wow.exe", version: "3.3.5a", profile: "wow-wotlk-3.3.5a", gamePath: args.gamePath };
      if (command === "game_state") return { profile: "wow-wotlk-3.3.5a", version: "3.3.5a", installedAt: 1, files: {} };
      if (command === "game_latest") return null;
      if (command === "game_patches") return [];
      if (command === "game_default_path") return null;
      if (command === "load_session_token") return window.__secureToken;
      if (command === "save_session_token") { window.__secureToken = args.token; return null; }
      if (command === "clear_session_token") { window.__secureToken = null; return null; }
      if (command === "logout_account") return {};
      if (command === "viewer_status") return { state: "unavailable", baseUrl: null, message: "e2e", cacheDir: null };
      if (command === "shop_thumb_get") return null;
      throw new Error(`comando nativo no simulado: ${command}`);
    },
  };
}, { base, expiresAt: Date.now() / 1000 + 3600, characters });

const pass = (name) => console.log("PASS", name);

try {
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.locator(".home-hero").waitFor({ timeout: 15000 });
  await page.locator(".home-champion-copy h3").waitFor({ timeout: 15000 });
  assert.equal(await page.locator(".home-champion-copy h3").innerText(), "Veldora");
  assert.match(await page.locator(".home-path-title p").innerText(), /3 de 3 pasos completados/);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("forja.session")).token), "");
  await pass("Inicio carga con la sesión restaurada desde el almacén seguro (token fuera de localStorage)");

  await page.getByRole("button", { name: "Cuenta", exact: true }).click();
  await page.locator(".account-banner").waitFor({ timeout: 15000 });
  await page.locator(".account-hero-card").first().waitFor({ timeout: 15000 });
  assert.equal(await page.locator(".account-hero-card").count(), 2);
  assert.equal(await page.getByText("Acta de la cuenta", { exact: false }).count() > 0, true);
  assert.equal(await page.getByText("Cambiar contraseña", { exact: false }).count() > 0, true);
  for (let i = 0; i < 40 && appearanceCalls < 2; i += 1) await new Promise((resolve) => setTimeout(resolve, 100));
  assert.ok(appearanceCalls >= 2, "Cuenta debe pedir la apariencia de los personajes");
  assert.equal(await page.locator(".account-hero-emblem").count(), 2);
  await pass("Cuenta tolera apariencias incompletas sin tumbar la aplicación y muestra dos héroes");

  denyShop = true;
  await page.getByRole("button", { name: "Tienda", exact: true }).click();
  await page.getByRole("button", { name: "Entrar al reino", exact: true }).waitFor({ timeout: 15000 });
  assert.equal(await page.evaluate(() => localStorage.getItem("forja.session")), null);
  assert.equal(await page.evaluate(() => window.__secureToken), null);
  await pass("Un 401 en una petición autenticada cierra la sesión y limpia localStorage y el almacén seguro");

  assert.deepEqual(pageErrors, []);
  console.log("HOME_ACCOUNT_UI_E2E_OK", JSON.stringify({ appearanceCalls }));
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}

