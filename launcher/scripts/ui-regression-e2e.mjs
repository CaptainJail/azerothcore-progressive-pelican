// Regresión de UI con datos "peores" (nombres largos, emoji, importes de 9 cifras y categorías largas).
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

const characters = [
  { guid: 90001, name: "Aleksandra Wiśniewska-Kowalczyk", level: 80, race: 4, class: 11, online: true, money: 123456789, xp: 0, xpIntoLevel: 0, xpForNextLevel: 1 },
  { guid: 90007, name: "🦊 Fox", level: 80, race: 8, class: 7, online: false, money: 2, xp: 0, xpIntoLevel: 0, xpForNextLevel: 1 },
  { guid: 90002, name: "Christopher Alexander Montgomery III", level: 60, race: 1, class: 1, online: false, money: 987654321, xp: 0, xpIntoLevel: 0, xpForNextLevel: 1 },
];
const longCategory = "Monturas legendarias de la expansión más reciente";
const shopItems = [
  { sku: "mount-1", kind: "mount", name: "Hoja de batalla de los Natoescarcha, edición del vigésimo aniversario (vinculada al alma)", description: null, category: longCategory, icon: "inv_misc_questionmark", displayId: null, iconName: null, previewDisplayId: null, priceCopper: 123456789, allowGold: true, allowFoc: true, priceFoc: 99999999, refId: 13335, quantity: 1, requirements: { level: 60, riding: 150, raceMask: 0, classMask: 0, profSkill: 0, profRank: 0, reqKind: "", reqIds: [], reqLabel: "" }, enabled: true, sortOrder: 0, owned: false, available: true, reason: null },
  { sku: "item-2", kind: "item_mail", name: "Pan de viaje del norte", description: null, category: "Consumibles", icon: "inv_misc_questionmark", displayId: null, iconName: null, previewDisplayId: null, priceCopper: 2500000, allowGold: true, allowFoc: false, priceFoc: 0, refId: 13335, quantity: 1, requirements: { level: 1, riding: 0, raceMask: 0, classMask: 0, profSkill: 0, profRank: 0, reqKind: "", reqIds: [], reqLabel: "" }, enabled: true, sortOrder: 1, owned: false, available: true, reason: null },
];
const friends = Array.from({ length: 8 }, (_, index) => ({ guid: 80000 + index, name: `Amigo de nombre largo número ${index}`, level: 80, race: 1, class: 1, online: index % 2 === 0, note: "" }));
const friendMessages = [{ id: 1, fromGuid: 80000, toGuid: 90001, fromName: friends[0].name, message: "Mensaje de prueba con un texto bastante largo para ocupar varias líneas dentro del panel de amigos.", status: "delivered", createdAt: Math.floor(Date.now() / 1000) - 60, deliveredAt: Math.floor(Date.now() / 1000) - 30 }];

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
    fs.createReadStream(file).pipe(res);
    return;
  }
  if (req.headers.authorization !== "Bearer e2e-token") return json(res, 401, { error: "sesión simulada ausente" });
  if (p === "/api/v1/health") return json(res, 200, { ok: true, service: "launcher-api", version: "e2e", game: "World of Warcraft 3.3.5a", realm: "Reino de Prueba" });
  if (p === "/api/v1/characters") return json(res, 200, characters);
  if (p === "/api/v1/account/permissions") return json(res, 200, { isAdmin: false, totpEnrolled: false, minGmlevel: 0 });
  if (p === "/api/v1/economy/wallet") return json(res, 200, { name: "FOC", balance: 999999999, reserved: 0, enabled: true, iconUrl: null });
  if (p === "/api/v1/friends") return json(res, 200, friends);
  if (p === "/api/v1/friends/messages") return json(res, 200, friendMessages);
  if (p === "/api/v1/shop/catalog") return json(res, 200, { items: shopItems, categories: [longCategory, "Consumibles"], character: characters[0], shopEnabled: true, bridgeOnline: true, focEnabled: true, focName: "FOC", focBuyRateCopper: 100000 });
  if (p === "/api/v1/shop/orders") return json(res, 200, []);
  if (p === "/api/v1/auction-house") return json(res, 200, { now: Math.floor(Date.now() / 1000), items: [], readOnly: false });
  if (p === "/api/v1/market/status") return json(res, 200, { writeEnabled: true, accountAllowed: true, canTrade: true });
  if (p === "/api/v1/character-market/status") return json(res, 200, { enabled: false, accountAllowed: false, economyEnabled: false, canTrade: false, commissionBps: 500, minPriceFocCenti: 100, maxPriceFocCenti: 100000 });
  return json(res, 200, {});
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: process.env.BRAVE_PATH || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: true, args: ["--no-sandbox", "--disable-gpu"] });

function makeInit({ base, expiresAt, characters }) {
  localStorage.setItem("forja.apiUrl", base);
  localStorage.setItem("forja.friendsOpen", "0");
  localStorage.setItem("forja.gamePath", "C:\\Games\\World of Warcraft");
  localStorage.setItem("forja.session", JSON.stringify({ token: "e2e-token", expiresAt, account: { id: 7, username: "e2e_internal", expansion: 2, email: null } }));
  localStorage.setItem("forja.selectedCharacter.7", "90001");
  let callbackId = 1;
  window.__TAURI_INTERNALS__ = {
    transformCallback: () => callbackId++,
    invoke: async (command, args = {}) => {
      if (command === "api_health") return { ok: true, service: "launcher-api", version: "e2e", game: "WoLK", realm: "Reino de Prueba" };
      if (command === "check_realm") return { auth: true, world: true, host: args.host || "127.0.0.1" };
      if (command === "list_characters") return characters;
      if (command === "game_status") return { installed: true, executable: "Wow.exe", version: "3.3.5a", profile: "wow-wotlk-3.3.5a", gamePath: args.gamePath };
      if (command === "game_state") return { profile: "wow-wotlk-3.3.5a", version: "3.3.5a", installedAt: 1, files: {} };
      if (command === "game_latest") return null;
      if (command === "game_patches") return [];
      if (command === "game_default_path") return null;
      if (command === "viewer_status") return { state: "unavailable", baseUrl: null, message: "e2e", cacheDir: null };
      if (command === "shop_thumb_get") return null;
      if (command === "shop_thumb_put") return null;
      if (command === "load_session_token") return "e2e-token";
      if (command === "save_session_token") return null;
      if (command === "clear_session_token") return null;
      throw new Error(`comando nativo no simulado: ${command}`);
    },
  };
}

const pass = (name) => console.log("PASS", name);

try {
  // Escritorio: dock abierto por defecto no tapa el selector; oro con separadores; inicial de emoji entera.
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await desktop.addInitScript(makeInit, { base, expiresAt: Date.now() / 1000 + 3600, characters });
  const page = await desktop.newPage();
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.locator(".home-hero").waitFor({ timeout: 15000 });
  await page.locator(".friends-toggle").click();
  await page.locator(".friends-dock.open .friends-panel").waitFor({ timeout: 5000 });
  await page.waitForTimeout(300);
  const dock = await page.evaluate(() => {
    const pill = document.querySelector(".character-pill");
    const dockEl = document.querySelector(".friends-dock");
    const pillRect = pill.getBoundingClientRect();
    const dockRect = dockEl.getBoundingClientRect();
    const top = document.elementFromPoint(pillRect.left + pillRect.width / 2, pillRect.top + pillRect.height / 2);
    return { insidePill: pill.contains(top), pillRight: Math.round(pillRect.right), dockLeft: Math.round(dockRect.left) };
  });
  assert.equal(dock.insidePill, true, "el dock abierto de Amigos no debe tapar el selector de personaje");
  assert.ok(dock.pillRight <= dock.dockLeft, `el selector (${dock.pillRight}) queda bajo el dock (${dock.dockLeft})`);
  await pass("Amigos abierto en escritorio no tapa el selector de personaje");

  assert.equal(await page.locator(".character-pill-gold .money-amount").getAttribute("title"), "12.345g 67s 89c");
  assert.match(await page.locator(".character-pill-gold").innerText(), /12\.345/);
  await pass("Los importes de oro llevan separador de miles");

  await page.locator(".character-pill").click();
  await page.locator(".character-option", { hasText: "🦊 Fox" }).click();
  await page.waitForTimeout(300);
  assert.equal(await page.locator(".character-pill-avatar").first().innerText(), "🦊");
  await pass("La inicial del avatar no parte emojis");
  await desktop.close();

  // Móvil: el Bazar con categoría larga no desborda a lo ancho.
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await mobile.addInitScript(makeInit, { base, expiresAt: Date.now() / 1000 + 3600, characters });
  const mobilePage = await mobile.newPage();
  await mobilePage.goto(base, { waitUntil: "domcontentloaded" });
  await mobilePage.locator(".home-hero").waitFor({ timeout: 15000 });
  await mobilePage.locator('.side-nav-button[aria-label="Tienda"]').first().click();
  await mobilePage.locator(".market-tabs").waitFor({ timeout: 15000 });
  await mobilePage.locator(".shop-item-card").first().waitFor({ timeout: 15000 });
  await mobilePage.waitForTimeout(500);
  const overflow = await mobilePage.evaluate(() => {
    const vw = window.innerWidth;
    const offenders = [...document.querySelectorAll(".shop-stack *")].filter((el) => {
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.right <= vw + 1) return false;
      // Los chips de categoría viven en una fila con scroll horizontal propio.
      for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (/(auto|scroll)/.test(style.overflowX) && node.scrollWidth > node.clientWidth + 1) return false;
      }
      return true;
    }).map((el) => `${el.tagName}.${String(el.className).slice(0, 30)}`).slice(0, 5);
    return { docOverflow: document.documentElement.scrollWidth - vw, offenders };
  });
  assert.equal(overflow.docOverflow, 0, "sin scroll horizontal en el documento");
  assert.deepEqual(overflow.offenders, [], `elementos del Bazar fuera de pantalla: ${overflow.offenders.join(", ")}`);
  await pass("Bazar en móvil con categoría larga cabe en 390 px");

  console.log("UI_REGRESSION_E2E_OK");
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
