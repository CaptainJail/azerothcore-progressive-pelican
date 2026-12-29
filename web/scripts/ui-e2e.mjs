// E2E de la web pública: landing, registro, login, panel, cambio de contraseña y móvil.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
if (!fs.existsSync(path.join(dist, "index.html"))) throw new Error("Ejecuta npm run build antes del E2E.");
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".woff": "font/woff", ".png": "image/png", ".svg": "image/svg+xml", ".json": "application/json" };

const account = { id: 7, username: "e2eplayer", expansion: 2, email: null };
const session = { token: "e2e-token", expiresAt: Math.floor(Date.now() / 1000) + 3600, account };
const characters = [
  { guid: 90001, name: "Aleksandra Wiśniewska-Kowalczyk", level: 80, race: 4, class: 11, online: true, money: 123456789, xpIntoLevel: 0, xpForNextLevel: 1 },
  { guid: 90007, name: "🦊 Fox", level: 80, race: 8, class: 7, online: false, money: 2, xpIntoLevel: 0, xpForNextLevel: 1 },
];
const wallet = { name: "FOC", balance: 99999999900, reserved: 0, enabled: true, iconUrl: null };
const posts = [];
let invalidLogin = false;
let failNextLogin = false;
let walletFail = false;

function json(res, status, value) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(value));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  const p = url.pathname;
  if (!p.startsWith("/launcher-api/")) {
    const relative = p === "/" ? "index.html" : p.replace(/^\/+/, "");
    let file = path.resolve(dist, relative);
    if (!file.startsWith(dist + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      // SPA: las rutas /cuenta, /faq, /descargar deben devolver index.html.
      if (!path.extname(relative)) file = path.join(dist, "index.html");
      else { res.writeHead(404); res.end(); return; }
    }
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
    return;
  }
  const api = p.replace(/^\/launcher-api/, "");
  let body = {};
  if (req.method === "POST") {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    try { body = JSON.parse(raw || "{}"); } catch { body = {}; }
  }
  if (api === "/api/v1/health") return json(res, 200, { ok: true, service: "launcher-api", version: "0.8.3", game: "World of Warcraft 3.3.5a", realm: "Reino de Prueba" });
  if (api === "/api/v1/accounts/register" && req.method === "POST") { posts.push({ path: api, body }); return json(res, 201, account); }
  if (api === "/api/v1/accounts/login" && req.method === "POST") {
    posts.push({ path: api, body });
    if (invalidLogin) return json(res, 401, { error: "Usuario o contraseña incorrectos." });
    if (failNextLogin) { failNextLogin = false; return json(res, 500, { error: "Fallo de autologin simulado." }); }
    return json(res, 200, session);
  }
  if (api === "/api/v1/characters") return json(res, 200, characters);
  if (api === "/api/v1/economy/wallet") return walletFail ? json(res, 503, { error: "Cartera no disponible." }) : json(res, 200, wallet);
  if (api === "/api/v1/accounts/change-password" && req.method === "POST") { posts.push({ path: api, body }); return json(res, 200, { ok: true }); }
  return json(res, 404, { error: "no encontrado" });
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: process.env.BRAVE_PATH || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: true, args: ["--no-sandbox", "--disable-gpu"] });
const pass = (name) => console.log("PASS", name);

async function assertNoOverflow(page, label) {
  const result = await page.evaluate(() => {
    const vw = window.innerWidth;
    const offenders = [...document.querySelectorAll("main *")].filter((el) => {
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.right <= vw + 1) return false;
      for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
        const s = getComputedStyle(node);
        if (/(auto|scroll)/.test(s.overflowX) && node.scrollWidth > node.clientWidth + 1) return false;
      }
      return true;
    }).map((el) => `${el.tagName}.${String(el.className).slice(0, 30)}`).slice(0, 6);
    return { docOverflow: document.documentElement.scrollWidth - vw, offenders };
  });
  assert.equal(result.docOverflow, 0, `${label}: scroll horizontal en el documento`);
  assert.deepEqual(result.offenders, [], `${label}: elementos fuera de pantalla: ${result.offenders.join(", ")}`);
}

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(String(error).slice(0, 160)));

  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.locator(".hero h1").waitFor({ timeout: 15000 });
  assert.match(await page.locator(".hero h1").innerText(), /Forja tu camino\s+en Azeroth/);
  assert.equal(await page.locator(".steps-path li").count(), 3);
  assert.equal(await page.locator(".feature-card").count(), 6);
  await page.locator(".wax-seal", { hasText: "Todo listo" }).waitFor({ timeout: 10000 });
  assert.equal(await page.locator(".signal-item").count(), 4);
  await pass("Landing: hero, 3 pasos, 6 tarjetas y reino en línea");

  await page.locator(".site-nav a", { hasText: "Descargar" }).first().click();
  await page.locator(".download-panel").waitFor();
  const downloadHref = await page.locator(".download-panel a.btn-primary").getAttribute("href");
  assert.ok(downloadHref?.startsWith("https://github.com/CaptainJail/azerothcore-progressive-pelican/releases/"));
  assert.match(downloadHref, /Forge%20of%20Azeroth_0\.8\.0_x64-setup\.exe/);
  await pass("Descarga apunta a GitHub Releases con el NSIS correcto");

  await page.locator(".site-nav a", { hasText: "Tu cuenta" }).click();
  await page.locator(".auth-switch button", { hasText: "Crear cuenta" }).click();
  const registerPostsBefore = posts.filter((post) => post.path === "/api/v1/accounts/register").length;
  await page.locator("#reg-username").fill("e2eplayer");
  await page.locator("#reg-password").fill("ClaveSegura1");
  await page.locator("#reg-repeat").fill("ClaveDistinta1");
  await page.locator("#reg-email").fill("test@example.com");
  await page.getByRole("button", { name: "Crear cuenta y entrar" }).click();
  await page.getByText("Las contraseñas no coinciden.", { exact: false }).waitFor();
  assert.equal(posts.filter((post) => post.path === "/api/v1/accounts/register").length, registerPostsBefore);
  await pass("Registro con contraseñas distintas falla en local sin llamar a la API");

  await page.locator("#reg-repeat").fill("ClaveSegura1");
  await page.getByRole("button", { name: "Crear cuenta y entrar" }).click();
  await page.locator(".account-head h1").waitFor({ timeout: 15000 });
  assert.equal(await page.locator(".account-head h1").innerText(), "e2eplayer");
  await page.locator(".character-row").first().waitFor({ timeout: 10000 });
  assert.equal(await page.locator(".character-row").count(), 2);
  const avatarTexts = await page.locator(".character-avatar").allInnerTexts();
  assert.ok(avatarTexts.includes("🦊"), `la inicial del emoji no debe partirse: ${JSON.stringify(avatarTexts)}`);
  assert.match(await page.locator(".wallet-balance").innerText(), /999\.999\.999,00/);
  assert.ok(!(await page.locator("main").innerText()).includes("undefined"));
  assert.ok(!(await page.locator("main").innerText()).includes("NaN"));
  await pass("Registro correcto entra al panel con personajes, emoji intacto y saldo FOC");

  await page.getByRole("button", { name: "Cambiar contraseña", exact: true }).click();
  await page.locator("#cp-current").fill("ClaveSegura1");
  await page.locator("#cp-next").fill("ClaveNueva2");
  await page.locator("#cp-repeat").fill("ClaveNueva2");
  await page.getByRole("button", { name: "Guardar contraseña" }).click();
  await page.getByText("Contraseña actualizada.", { exact: false }).waitFor({ timeout: 10000 });
  assert.equal(posts.at(-1).path, "/api/v1/accounts/change-password");
  await pass("Cambio de contraseña funciona contra la API simulada");

  await page.getByRole("button", { name: "Cerrar sesión", exact: true }).click();
  await page.locator(".auth-form h1").waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem("forja.web.session.v1")), null);
  await pass("Cerrar sesión limpia el token y vuelve al login");

  await page.locator(".auth-switch button", { hasText: "Iniciar sesión" }).click();
  invalidLogin = true;
  await page.locator("#login-username").fill("e2eplayer");
  await page.locator("#login-password").fill("ClaveIncorrecta1");
  await page.locator(".auth-form .btn-primary").click();
  await page.getByText("Usuario o contraseña incorrectos.", { exact: false }).waitFor({ timeout: 10000 });
  invalidLogin = false;
  await pass("Login inválido muestra el error del backend");

  await page.evaluate(() => {
    const expired = { token: "e2e-token", expiresAt: Math.floor(Date.now() / 1000) - 60, account: { id: 7, username: "e2eplayer", expansion: 2, email: null } };
    localStorage.setItem("forja.web.session.v1", JSON.stringify(expired));
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator(".auth-form h1").waitFor({ timeout: 15000 });
  assert.equal(await page.evaluate(() => localStorage.getItem("forja.web.session.v1")), null);
  await pass("Sesión expirada vuelve al login y limpia la clave");

  await page.locator("#login-username").fill("e2eplayer");
  await page.locator("#login-password").fill("ClaveSegura1");
  await page.locator(".auth-form .btn-primary").click();
  await page.locator(".account-head h1").waitFor({ timeout: 15000 });
  await assertNoOverflow(page, "panel escritorio");

  // Por defecto no se persiste la sesión: vive solo en memoria.
  assert.equal(await page.evaluate(() => localStorage.getItem("forja.web.session.v1")), null);
  await page.getByRole("button", { name: "Cerrar sesión", exact: true }).click();
  await page.locator(".auth-form h1").waitFor();
  await page.locator(".auth-switch button", { hasText: "Iniciar sesión" }).click();
  await page.locator("#login-username").fill("e2eplayer");
  await page.locator("#login-password").fill("ClaveSegura1");
  await page.locator("#login-remember").check();
  await page.locator(".auth-form .btn-primary").click();
  await page.locator(".account-head h1").waitFor({ timeout: 15000 });
  assert.ok(await page.evaluate(() => localStorage.getItem("forja.web.session.v1") !== null));
  await pass("Sin Recordar la sesión es solo memoria; con Recordar se guarda en localStorage");

  await page.getByRole("button", { name: "Cerrar sesión", exact: true }).click();
  await page.locator(".auth-form h1").waitFor();
  await page.locator(".auth-switch button", { hasText: "Iniciar sesión" }).click();
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    window.__originalSetItem = original;
    Storage.prototype.setItem = function () { throw new Error("almacenamiento bloqueado (E2E)"); };
  });
  await page.locator("#login-username").fill("e2eplayer");
  await page.locator("#login-password").fill("ClaveSegura1");
  await page.locator("#login-remember").check();
  await page.locator(".auth-form .btn-primary").click();
  await page.locator(".account-head h1").waitFor({ timeout: 15000 });
  await page.evaluate(() => { Storage.prototype.setItem = window.__originalSetItem; });
  await pass("Con el almacenamiento bloqueado la sesión entra igualmente (persistencia no obligatoria)");

  await page.getByRole("button", { name: "Cerrar sesión", exact: true }).click();
  await page.locator(".auth-form h1").waitFor();
  await page.locator(".auth-switch button", { hasText: "Crear cuenta" }).click();
  failNextLogin = true;
  await page.locator("#reg-username").fill("e2eplayer");
  await page.locator("#reg-password").fill("ClaveSegura1");
  await page.locator("#reg-repeat").fill("ClaveSegura1");
  await page.getByRole("button", { name: "Crear cuenta y entrar" }).click();
  await page.getByText("Cuenta creada. Inicia sesión con tu usuario y contraseña.", { exact: false }).waitFor({ timeout: 15000 });
  await page.locator("#login-password").fill("ClaveSegura1");
  await page.locator(".auth-form .btn-primary").click();
  await page.locator(".account-head h1").waitFor({ timeout: 15000 });
  await pass("Si el autologin falla tras registrarse, se pasa al login en vez de reintentar el registro");

  walletFail = true;
  await page.getByRole("button", { name: "Cerrar sesión", exact: true }).click();
  await page.locator(".auth-form h1").waitFor();
  await page.locator(".auth-switch button", { hasText: "Iniciar sesión" }).click();
  await page.locator("#login-username").fill("e2eplayer");
  await page.locator("#login-password").fill("ClaveSegura1");
  await page.locator(".auth-form .btn-primary").click();
  await page.locator(".account-head h1").waitFor({ timeout: 15000 });
  await page.locator(".character-row").first().waitFor({ timeout: 10000 });
  await page.getByText("No se pudo consultar la cartera FOC.", { exact: false }).waitFor();
  assert.equal(await page.locator(".character-row").count(), 2);
  walletFail = false;
  await pass("Si la cartera falla, los personajes siguen visibles con error independiente");

  await page.evaluate(() => {
    const soon = { token: "e2e-token", expiresAt: Math.floor(Date.now() / 1000) + 2, account: { id: 7, username: "e2eplayer", expansion: 2, email: null } };
    localStorage.setItem("forja.web.session.v1", JSON.stringify(soon));
  });
  await page.goto(`${base}/cuenta`, { waitUntil: "domcontentloaded" });
  await page.locator(".account-head h1").waitFor({ timeout: 15000 });
  await page.getByText("Tu sesión ha caducado. Vuelve a iniciar sesión.", { exact: false }).waitFor({ timeout: 12000 });
  await page.locator(".auth-form h1").waitFor();
  await pass("La caducidad se supervisa sola y devuelve al login con aviso");
  await context.close();

  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const mobilePage = await mobile.newPage();
  await mobilePage.goto(base, { waitUntil: "domcontentloaded" });
  await mobilePage.locator(".hero h1").waitFor({ timeout: 15000 });
  await mobilePage.waitForTimeout(600);
  await assertNoOverflow(mobilePage, "landing móvil 390");
  await mobilePage.locator(".site-nav a", { hasText: "Tu cuenta" }).click();
  await mobilePage.locator(".auth-switch button", { hasText: "Crear cuenta" }).click();
  await mobilePage.locator("#reg-username").fill("e2eplayer");
  await mobilePage.locator("#reg-password").fill("ClaveSegura1");
  await mobilePage.locator("#reg-repeat").fill("ClaveSegura1");
  await mobilePage.getByRole("button", { name: "Crear cuenta y entrar" }).click();
  await mobilePage.locator(".account-head h1").waitFor({ timeout: 15000 });
  await mobilePage.locator(".character-row").first().waitFor({ timeout: 10000 });
  await assertNoOverflow(mobilePage, "panel móvil 390");
  await pass("Landing y panel sin desbordes a 390 px");

  assert.deepEqual(pageErrors, []);
  await mobile.close();
  console.log("WEB_E2E_OK", JSON.stringify({ apiPosts: posts.length }));
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}


