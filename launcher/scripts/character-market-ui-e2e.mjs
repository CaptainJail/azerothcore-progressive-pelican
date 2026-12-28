// E2E del mercado de personajes contra el bundle real y una API simulada.
// No usa cuentas, FOC ni personajes reales. La autoridad en producción es el
// PROCEDURE MySQL; aquí se verifica la UI, la clave idempotente y el seguimiento.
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
const json = (res, status, value) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(value)); };
const nowIso = () => new Date().toISOString();

let allowed = false;
let operationsEnabled = true;
let failNextBuyNetwork = false;
let failPollsFor = 0;
let nextId = 1;
let posts = [];
const orders = new Map();
const byKey = new Map();
const reads = new Map();
const listings = [
  { id: 100, characterGuid: 91001, characterName: "Campeón Ajeno", characterLevel: 80, priceFocCenti: 25000, commissionBps: 1000, feeFocCenti: 2500, sellerNetFocCenti: 22500, mine: false, createdAt: nowIso() },
  { id: 101, characterGuid: 91002, characterName: "Retirado", characterLevel: 70, priceFocCenti: 5000, commissionBps: 1000, feeFocCenti: 500, sellerNetFocCenti: 4500, mine: true, createdAt: nowIso() },
];
const sellers = [
  { guid: 90002, name: "Vendible", level: 80, race: 1, class: 1, money: 5000000, eligible: true, blocker: null },
  { guid: 90003, name: "ConGremio", level: 60, race: 2, class: 3, money: 1000, eligible: false, blocker: "Debe salir de su gremio." },
];

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  const p = url.pathname;
  if (!p.startsWith("/api/")) {
    const relative = p === "/" ? "index.html" : p.replace(/^\/+/, "");
    const file = path.resolve(dist, relative);
    if (!file.startsWith(dist + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res); return;
  }
  if (req.headers.authorization !== "Bearer e2e-token") return json(res, 401, { error: "sesión simulada ausente" });
  if (p === "/api/v1/health") return json(res, 200, { ok: true, service: "launcher-api", version: "e2e-mock", game: "World of Warcraft 3.3.5a", realm: "Staging" });
  if (p === "/api/v1/characters") return json(res, 200, [{ guid: 90002, name: "Vendible", level: 80, race: 1, class: 1, online: false, money: 5000000, xp: 0, xpIntoLevel: 0, xpForNextLevel: 1 }]);
  if (p === "/api/v1/account/permissions") return json(res, 200, { isAdmin: false, totpEnrolled: false, minGmlevel: 0 });
  if (p === "/api/v1/economy/wallet") return json(res, 200, { name: "FOC", balance: 500, reserved: 10, enabled: true, iconUrl: null });
  if (p === "/api/v1/friends") return json(res, 200, []);
  if (p === "/api/v1/shop/catalog") return json(res, 200, { items: [], categories: [], character: null, shopEnabled: true, bridgeOnline: true, focEnabled: true, focName: "FOC", focBuyRateCopper: 0 });
  if (p === "/api/v1/shop/orders") return json(res, 200, []);
  if (p === "/api/v1/character-market/status") return json(res, 200, { enabled: operationsEnabled, accountAllowed: allowed, economyEnabled: true, canTrade: allowed && operationsEnabled, commissionBps: 1000, minPriceFocCenti: 100, maxPriceFocCenti: 1000000000, minLevel: 10, maxCharactersPerAccount: 10 });
  if (p === "/api/v1/character-market/characters") return json(res, 200, { characters: sellers });
  if (p === "/api/v1/character-market/listings" && req.method === "GET") return json(res, 200, { listings });
  const op = p.match(/^\/api\/v1\/character-market\/operations\/(\d+)$/);
  if (op && req.method === "GET") {
    if (Number(op[1]) === 3 && failPollsFor > 0) {
      failPollsFor -= 1;
      return json(res, 503, { error: "Sondeo no disponible (simulación E2E)." });
    }
    const order = orders.get(Number(op[1]));
    if (!order) return json(res, 404, { error: "Operación no encontrada." });
    if (order.status === "pending" || order.status === "processing") {
      const seen = (reads.get(order.id) || 0) + 1; reads.set(order.id, seen);
      if (seen === 1) { order.status = "processing"; order.attempts = 1; }
      else {
        order.status = "completed"; order.finishedAt = nowIso();
        order.resultMessage = order.action === "create" ? "Personaje publicado y retirado de tu cuenta hasta que se venda o canceles." : "Compra completada; el personaje ya pertenece a tu cuenta.";
      }
    }
    return json(res, 200, order);
  }
  const post = p.match(/^\/api\/v1\/character-market\/listings(?:\/(\d+)\/(cancel|buy))?$/);
  if (post && req.method === "POST") {
    let raw = ""; for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    posts.push({ path: p, body });
    const old = byKey.get(body.idempotencyKey);
    if (old) return json(res, 200, old);
    const action = post[2] || "create";
    const listingId = post[1] ? Number(post[1]) : null;
    const price = action === "create" ? body.priceFocCenti : action === "buy" ? 25000 : 5000;
    const order = { id: nextId++, action, characterGuid: action === "create" ? body.characterGuid : action === "buy" ? 91001 : 91002, listingId, priceFocCenti: price, status: "pending", resultCode: null, resultMessage: null, attempts: 0, createdAt: nowIso(), finishedAt: null };
    orders.set(order.id, order); byKey.set(body.idempotencyKey, order);
    if (action === "buy" && failNextBuyNetwork) { failNextBuyNetwork = false; return json(res, 502, { error: "Respuesta perdida después de encolar (simulación E2E)." }); }
    return json(res, 202, order);
  }
  return json(res, 200, {});
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: process.env.BRAVE_PATH || "C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe", headless: true, args: ["--no-sandbox", "--disable-gpu"] });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const page = await context.newPage();
const pageErrors = [];
page.on("pageerror", (error) => pageErrors.push(String(error)));
await page.addInitScript(({ base, expiresAt }) => {
  localStorage.setItem("forja.apiUrl", base);
  localStorage.setItem("forja.friendsOpen", "0");
  localStorage.setItem("forja.gamePath", "C:\\Games\\World of Warcraft");
  localStorage.setItem("forja.session", JSON.stringify({ token: "e2e-token", expiresAt, account: { id: 7, username: "e2e_internal", expansion: 2, email: null } }));
  localStorage.setItem("forja.selectedCharacter.7", "90002");
  let callbackId = 1;
  window.__TAURI_INTERNALS__ = {
    transformCallback: () => callbackId++,
    invoke: async (command, args = {}) => {
      if (command === "api_health") return { ok: true, service: "launcher-api", version: "e2e", game: "WoLK", realm: "Staging" };
      if (command === "check_realm") return { auth: true, world: true, host: args.host || "127.0.0.1" };
      if (command === "list_characters") return [{ guid: 90002, name: "Vendible", level: 80, race: 1, class: 1, online: false, money: 5000000, xp: 0, xpIntoLevel: 0, xpForNextLevel: 1 }];
      if (command === "game_status") return { installed: true, executable: "Wow.exe", version: "3.3.5a", profile: "wow-wotlk-3.3.5a", gamePath: args.gamePath };
      if (command === "game_state") return { profile: "wow-wotlk-3.3.5a", version: "3.3.5a", installedAt: 1, files: {} };
      if (command === "game_latest") return null;
      if (command === "game_patches") return [];
      if (command === "game_default_path") return null;
      throw new Error(`comando nativo no simulado: ${command}`);
    },
  };
}, { base, expiresAt: Date.now() + 3600000 });

const pass = async (name) => console.log("PASS", name);
const waitDone = (id) => page.getByText(`Recibo #${id}`, { exact: false }).waitFor({ timeout: 10000 });

try {
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Tienda", exact: true }).click();
  await page.getByRole("button", { name: "Bazar del reino", exact: true }).waitFor();
  await page.getByRole("button", { name: "Personajes", exact: true }).click();
  await page.getByRole("heading", { name: "Casa de personajes" }).waitFor({ timeout: 10000 });
  await page.getByText("Mercado cerrado temporalmente", { exact: false }).waitFor();
  await pass("cuenta no incluida ve Personajes dentro de Tienda con el mercado cerrado");

  allowed = true;
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Tienda", exact: true }).click();
  await page.getByRole("button", { name: "Personajes", exact: true }).click();
  assert.deepEqual((await page.locator(".market-tabs button").allTextContents()).map((label) => label.trim()), ["Bazar del reino", "Casa de Subastas", "Personajes"]);
  await page.getByRole("heading", { name: "Casa de personajes" }).waitFor({ timeout: 10000 });
  assert.match(await page.locator(".cm-hall-facts").innerText(), /490,00 FOC/);
  await page.getByText("Debe salir de su gremio.", { exact: false }).waitFor();
  await pass("Tienda muestra las tres pestañas y, con cuenta autorizada, saldo disponible y bloqueos de elegibilidad");

  await page.getByRole("button", { name: "Vender personaje", exact: true }).click();
  await page.getByLabel("Precio de venta en FOC").fill("125.50");
  await page.getByLabel(/Entiendo que el personaje sale/).check();
  await page.getByRole("button", { name: "Publicar personaje", exact: true }).click();
  await waitDone(1);
  await page.getByRole("button", { name: "Descartar recibo" }).click();
  assert.equal(posts.length, 1);
  assert.equal(posts[0].path, "/api/v1/character-market/listings");
  assert.deepEqual({ ...posts[0].body, idempotencyKey: "<key>" }, { characterGuid: 90002, priceFocCenti: 12550, idempotencyKey: "<key>" });
  assert.match(posts[0].body.idempotencyKey, /^launcher-char-/);
  await pass("publicar personaje exige precio, confirmación explícita y seguimiento hasta completar");

  failNextBuyNetwork = true;
  await page.locator(".cm-card", { hasText: "Campeón Ajeno" }).click();
  await page.locator(".cm-detail-panel").getByRole("button", { name: "Comprar personaje", exact: true }).click();
  await page.getByLabel(/He comprobado el personaje/).check();
  await page.getByRole("button", { name: "Comprar por 250,00 FOC", exact: true }).click();
  await page.getByText("No se recibió un recibo", { exact: false }).waitFor({ timeout: 10000 });
  const buyKey = posts[1].body.idempotencyKey;
  assert.equal(posts.length, 2);
  assert.equal(orders.size, 2, "un fallo de red no debe duplicar la orden en el servidor");
  assert.ok(await page.evaluate(() => Object.keys(localStorage).some((key) => key.startsWith("forja.characterMarket.pending."))));
  await page.getByRole("button", { name: "Reintentar", exact: true }).click();
  await waitDone(2);
  // El recibo aparece al recibir la operación; espera al segundo sondeo que la da por completada.
  for (let i = 0; i < 60 && (reads.get(2) || 0) < 2; i += 1) await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(posts.at(-1).body.idempotencyKey, buyKey);
  assert.equal(posts.at(-1).body.expectedPriceCenti, 25000);
  assert.equal(orders.size, 2);
  assert.equal(reads.get(2), 2);
  await pass("error de red conserva la clave; reintento recupera el mismo recibo y completa una sola compra");

  const beforeReload = posts.length;
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Tienda", exact: true }).click();
  await page.getByRole("button", { name: "Personajes", exact: true }).click();
  await page.getByText("Recibo #2", { exact: false }).waitFor({ timeout: 10000 });
  assert.equal(posts.length, beforeReload);
  await pass("recarga recupera el recibo terminal sin reenviar la compra");

  // Sondeo con fallos: una nueva publicación encola la operación #3 y las consultas fallan 6 veces.
  await page.getByRole("button", { name: "Vender personaje", exact: true }).click();
  await page.getByLabel("Precio de venta en FOC").fill("50");
  await page.getByLabel(/Entiendo que el personaje sale/).check();
  const postsBeforeStall = posts.length;
  failPollsFor = 6;
  await page.getByRole("button", { name: "Publicar personaje", exact: true }).click();
  await page.getByText("No la repitas; pulsa «Reintentar consulta»", { exact: false }).waitFor({ timeout: 60000 });
  assert.equal(failPollsFor, 0, "el sondeo debe detenerse tras 6 fallos");
  assert.equal(posts.length, postsBeforeStall + 1, "publicar una sola vez");
  await page.getByRole("button", { name: "Reintentar consulta", exact: true }).click();
  await page.getByText("Recibo #3", { exact: false }).waitFor({ timeout: 15000 });
  assert.equal(posts.length, postsBeforeStall + 1, "reintentar la consulta no reenvía la publicación");
  await pass("sondeo pausado tras 6 fallos: avisa, no reenvía y Reintentar consulta completa la publicación");

  operationsEnabled = false;
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Tienda", exact: true }).click();
  await page.getByRole("button", { name: "Personajes", exact: true }).click();
  await page.getByRole("heading", { name: "Casa de personajes" }).waitFor({ timeout: 10000 });
  await page.getByText("Mercado cerrado temporalmente", { exact: false }).waitFor();
  await pass("mercado deshabilitado conserva la pestaña y explica que está cerrado");
  assert.deepEqual(pageErrors, []);
  console.log("CHARACTER_MARKET_UI_E2E_OK", JSON.stringify({ posts: posts.length, orders: orders.size }));
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
