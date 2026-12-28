// E2E determinista del panel de mercado: Brave/Chromium headless contra el
// bundle real y una API HTTP simulada con estado. No usa credenciales reales.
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
const now = () => Math.floor(Date.now() / 1000);
const auction = { id: 990001, houseId: 7, itemGuid: 910001, itemEntry: 19019, count: 1, name: "Espada de Prueba", quality: 4, itemLevel: 80, buyoutPrice: 200000, startBid: 100000, currentBid: 100000, endsAt: now() + 3600, mine: false };
const orderById = new Map();
const orderByKey = new Map();
const posts = [];
let nextId = 1;
let tradeEnabled = true;
let failNextBidNetwork = false;
let polls = new Map();
let gameRequests = [];
let failPollsFor = 0;

function json(res, status, value) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(value));
}
function advance(order) {
  const seen = (polls.get(order.id) || 0) + 1;
  polls.set(order.id, seen);
  if (seen === 1) { order.status = "processing"; order.attempts = 1; }
  else {
    order.status = "completed"; order.resultBidCopper = order.amountCopper; order.finishedAt = new Date().toISOString();
    if (order.action === "bid" || order.action === "buyout") auction.currentBid = order.amountCopper;
  }
  return order;
}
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
  if (p === "/api/v1/characters") return json(res, 200, [{ guid: 90002, name: "StageBidder1", level: 80, race: 1, class: 1, online: false, money: 5000000, xp: 0, xpIntoLevel: 0, xpForNextLevel: 1 }]);
  if (p === "/api/v1/account/permissions") return json(res, 200, { isAdmin: false, totpEnrolled: false, minGmlevel: 0 });
  if (p === "/api/v1/economy/wallet") return json(res, 200, { name: "FOC", balance: 0, reserved: 0, enabled: false, iconUrl: null });
  if (p === "/api/v1/friends") return json(res, 200, []);
  if (p === "/api/v1/shop/catalog") return json(res, 200, { items: [], categories: [], character: null, shopEnabled: true, bridgeOnline: true, focEnabled: false, focName: "FOC", focBuyRateCopper: 0 });
  if (p === "/api/v1/shop/orders") return json(res, 200, []);
  if (p === "/api/v1/characters/90002/inventory") return json(res, 200, { character: { guid: 90002, name: "StageBidder1" }, items: [] });
  if (p === "/api/v1/auction-house") return json(res, 200, { now: now(), items: [auction], readOnly: true });
  if (p === "/api/v1/market/status") return json(res, 200, { writeEnabled: tradeEnabled, accountAllowed: true, canTrade: tradeEnabled });
  const op = p.match(/^\/api\/v1\/market\/operations\/(\d+)$/);
  if (op && req.method === "GET") {
    if (op[1] === "4" && failPollsFor > 0) {
      failPollsFor -= 1;
      return json(res, 503, { error: "Sondeo no disponible (simulación E2E)." });
    }
    const order = orderById.get(Number(op[1]));
    if (!order) return json(res, 404, { error: "Operación no encontrada." });
    return json(res, 200, order.status === "pending" || order.status === "processing" ? advance(order) : order);
  }
  const post = p.match(/^\/api\/v1\/market\/auctions\/(\d+)\/(bids|buyout)$/);
  if (post && req.method === "POST") {
    let raw = ""; for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    posts.push({ auction: Number(post[1]), action: post[2] === "bids" ? "bid" : "buyout", body });
    const old = orderByKey.get(body.idempotencyKey);
    if (old) return json(res, 200, old);
    const action = post[2] === "bids" ? "bid" : "buyout";
    const order = { id: nextId++, action, auctionId: Number(post[1]), characterGuid: body.characterGuid, amountCopper: body.amountCopper, status: "pending", errorCode: null, errorMessage: null, resultBidCopper: null, attempts: 0, createdAt: new Date().toISOString(), finishedAt: null };
    orderById.set(order.id, order); orderByKey.set(body.idempotencyKey, order);
    // Simula un proxy que perdió la respuesta después de encolar: la orden
    // existe, pero el launcher recibe un error y debe reintentar la misma clave.
    if (action === "bid" && failNextBidNetwork) {
      failNextBidNetwork = false;
      return json(res, 502, { error: "Respuesta perdida después de encolar (simulación E2E)." });
    }
    return json(res, 202, order);
  }
  gameRequests.push(`${req.method} ${p}`);
  return json(res, 200, {});
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;
const base = `http://127.0.0.1:${port}`;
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
  // Simula la presencia de la aplicación de escritorio con el cliente instalado
  // para recorrer la misma navegación y componentes que usa el jugador.
  let callbackId = 1;
  window.__TAURI_INTERNALS__ = {
    transformCallback: () => callbackId++,
    invoke: async (command, args = {}) => {
      if (command === "api_health") return { ok: true, service: "launcher-api", version: "e2e", game: "WoLK", realm: "Staging" };
      if (command === "check_realm") return { auth: true, world: true, host: args.host || "127.0.0.1" };
      if (command === "list_characters") return [{ guid: 90002, name: "StageBidder1", level: 80, race: 1, class: 1, online: false, money: 5000000, xp: 0, xpIntoLevel: 0, xpForNextLevel: 1 }];
      if (command === "game_status") return { installed: true, executable: "Wow.exe", version: "3.3.5a", profile: "wow-wotlk-3.3.5a", gamePath: args.gamePath };
      if (command === "game_state") return { profile: "wow-wotlk-3.3.5a", version: "3.3.5a", installedAt: 1, files: {} };
      if (command === "game_latest") return null;
      if (command === "game_patches") return [];
      if (command === "game_default_path") return null;
      throw new Error(`comando nativo no simulado: ${command}`);
    },
  };
}, { base, expiresAt: Date.now() + 3600000 });

async function pass(name) { console.log("PASS", name); }
async function openAuctions(withForm = true) {
  await page.getByRole("button", { name: "Tienda", exact: true }).click();
  await page.getByRole("button", { name: "Casa de Subastas", exact: true }).click();
  await page.getByRole("button", { name: "Pujar o comprar" }).click();
  await page.getByRole("heading", { name: "Espada de Prueba" }).waitFor();
  if (withForm) await page.getByLabel("Oferta en oro").waitFor();
}
try {
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Inventario", exact: true }).click();
  await page.getByRole("heading", { name: "Inventario y baúl" }).waitFor();
  assert.equal(await page.getByRole("button", { name: /Casa de Subastas/ }).count(), 0);
  await pass("Inventario ya no muestra pestaña ni contenido de la Casa de Subastas");
  await openAuctions();
  await pass("Tienda muestra la Casa de Subastas como pestaña y renderiza el panel de mercado");
  assert.equal(await page.getByLabel("Oferta en oro").inputValue(), "10");
  await page.getByRole("button", { name: "Revisar y pujar" }).click();
  await page.getByRole("button", { name: "Enviar puja" }).click();
  await page.getByText("Operación #1 completada", { exact: false }).waitFor({ timeout: 8000 });
  assert.equal(posts.length, 1);
  assert.deepEqual({ ...posts[0].body, idempotencyKey: "<key>" }, { characterGuid: 90002, amountCopper: 100000, expectedCurrentBid: 100000, expectedBuyout: 200000, idempotencyKey: "<key>" });
  assert.match(posts[0].body.idempotencyKey, /^launcher-/);
  await pass("puja mínima: 10 oro convertidos a 100000 cobre, snapshot correcto y seguimiento pending-processing-completed");

  await page.getByRole("button", { name: "Preparar otra operación" }).click();
  await page.getByLabel("Oferta en oro").fill("10.5");
  failNextBidNetwork = true;
  await page.getByRole("button", { name: "Revisar y pujar" }).click();
  await page.getByRole("button", { name: "Enviar puja" }).click();
  try {
    await page.getByText("La clave de este intento se conserva", { exact: false }).waitFor({ timeout: 8000 });
  } catch (error) {
    console.log("DEBUG network retry", JSON.stringify({ posts: posts.length, orders: [...orderById.values()], marketText: (await page.locator(".market-trade-panel").innerText()).slice(-900) }));
    throw error;
  }
  assert.equal(orderById.size, 2);
  const firstKey = posts[1].body.idempotencyKey;
  await pass("error de red después de encolar conserva la intención y su clave");
  await page.getByRole("button", { name: "Revisar y pujar" }).click();
  await page.getByRole("button", { name: "Enviar puja" }).click();
  await page.getByText("Operación #2 completada", { exact: false }).waitFor({ timeout: 8000 });
  assert.equal(posts.length, 3);
  assert.equal(posts[2].body.idempotencyKey, firstKey);
  assert.equal(orderById.size, 2);
  assert.equal(orderById.get(2).amountCopper, 105000);
  assert.equal(orderById.get(2).attempts, 1);
  await pass("reintento idéntico reutiliza la clave, recibe el mismo recibo y no duplica la orden");

  await page.getByRole("button", { name: "Preparar otra operación" }).click();
  await page.getByRole("button", { name: "Comprar ya" }).click();
  await page.getByRole("button", { name: /Comprar por 20g/ }).click();
  await page.getByRole("button", { name: "Comprar ahora" }).click();
  await page.getByText("Operación #3 registrada", { exact: false }).waitFor({ timeout: 8000 });
  assert.equal(posts.at(-1).action, "buyout");
  assert.equal(posts.at(-1).body.amountCopper, 200000);
  assert.ok(await page.evaluate(() => localStorage.getItem("forja.market.pending.90002.990001") !== null));
  await pass("compra inmediata envía importe exacto y persiste recibo con operación");

  const beforeReloadPosts = posts.length;
  polls.set(3, 0);
  await page.reload({ waitUntil: "domcontentloaded" });
  await openAuctions(false);
  await page.getByText("Operación #3 completada", { exact: false }).waitFor({ timeout: 10000 });
  assert.equal(posts.length, beforeReloadPosts);
  await pass("recarga recupera el recibo sin reenviar la compra y completa el seguimiento");

  // Sondeo con fallos: la operación #4 se encola pero las primeras consultas fallan;
  // tras 5 fallos (más la consulta inicial de recuperación) el panel se pausa y ofrece Reintentar consulta.
  await page.getByRole("button", { name: "Preparar otra operación" }).click();
  failPollsFor = 6;
  await page.getByRole("button", { name: "Comprar ya", exact: true }).click();
  await page.getByRole("button", { name: /Comprar por 20g/ }).click();
  await page.getByRole("button", { name: "Comprar ahora" }).click();
  const stalled = page.getByText("Pulsa «Reintentar consulta» para continuar", { exact: false });
  await stalled.waitFor({ timeout: 60000 });
  assert.equal(await page.getByRole("button", { name: "Reintentar consulta", exact: true }).count(), 1);
  assert.equal(failPollsFor, 0, "el sondeo debe haberse detenido tras los 5 fallos");
  const pollsBeforeRetry = (polls.get(4) || 0);
  await page.getByRole("button", { name: "Reintentar consulta", exact: true }).click();
  await page.getByText("Operación #4 completada", { exact: false }).waitFor({ timeout: 15000 });
  assert.ok((polls.get(4) || 0) > pollsBeforeRetry, "el reintento debe reanudar el seguimiento");
  assert.equal(posts.filter((post) => post.action === "buyout").length, 2, "pausar el sondeo no reenvía la compra");
  await pass("sondeo pausado tras 5 fallos: avisa, no reenvía y Reintentar consulta completa la operación");

  await page.getByRole("button", { name: "Preparar otra operación" }).click();
  tradeEnabled = false;
  await page.reload({ waitUntil: "domcontentloaded" });
  await openAuctions(false);
  try {
    await page.getByText("Las operaciones desde el launcher no están disponibles temporalmente", { exact: false }).waitFor({ timeout: 8000 });
  } catch (error) {
    console.log("DEBUG closed switch", JSON.stringify({ tradeEnabled, marketText: await page.locator(".market-trade-panel").innerText().catch(() => "sin panel"), bodyEnd: (await page.locator("body").innerText()).slice(-500) }));
    throw error;
  }
  assert.equal(await page.getByRole("button", { name: "Revisar y pujar" }).count(), 0);
  await pass("servicio cerrado muestra un aviso neutral y no ofrece envío");
  assert.deepEqual(pageErrors, []);
  console.log("MARKET_UI_E2E_OK", JSON.stringify({ posts: posts.length, orders: orderById.size, gameRequests: [...new Set(gameRequests)] }));
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}


