# Web pública de Forge of Azeroth — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Landing pública del servidor con descarga del launcher desde GitHub Releases y cuenta de jugador (login/registro/panel) en carpeta nueva `web/`, sin backend nuevo.

**Architecture:** Sitio estático Vite + React + TypeScript en `web/`, que consume la API existente de `services/launcher-api`. Se despliega con nginx en Coolify; nginx sirve `dist/` y hace proxy inverso de `/launcher-api/` al backend, para que la web y la API compartan origen. La URL pública la decide el usuario después.

**Tech Stack:** Vite 8, React 19, TypeScript 7, React Router, CSS propio con tokens del launcher (mismas fuentes `@fontsource/forum`, `@fontsource/marcellus`, `@fontsource/alegreya-sans`).

**Spec:** `docs/superpowers/specs/2026-12-29-web-landing-design.md`

## Global Constraints

- Carpeta nueva `web/` (hermana de `launcher/`). No modificar `launcher/` ni `services/`.
- Ningún asset ni marca de Blizzard (ni logo de WoW, ni video/cinemáticas, ni iconos del juego). Identidad propia.
- Descarga del launcher solo desde GitHub Releases.
- Sin backend nuevo. Recuperación de contraseña = texto "contacta al admin en Discord".
- FOC solo con oro del juego. El sitio no vende nada y no muestra FOC por dinero real.
- Validaciones de la API reales: usuario 4–16 caracteres alfanuméricos; contraseña 6–16 caracteres ASCII visibles sin espacios; email opcional.
- Token de sesión en `localStorage` con `expiresAt`; no hay keyring en navegador. Logout borra el token.
- Rutas: `/`, `/cuenta`, `/descargar`, `/faq`.

## Review Focus

1. Sesión expirada o token inválido: la app debe volver al formulario de login, no quedarse en el panel (test en Tarea 3).
2. Usuario o contraseña con formato inválido: el error del backend (`{"error": ...}`) se muestra traducido al usuario, no un error técnico crudo (test en Tarea 3).
3. Cuenta sin personajes o wallet deshabilitada: el panel muestra estado vacío/neutral, no `undefined`/`NaN` (test en Tarea 3).
4. API caída o sin red: mensaje claro y botón reintentar en login/registro/estado (test en Tarea 3 y Tarea 5).
5. Móvil 320–390 px: hero, pasos, tarjetas y formularios sin desbordar horizontalmente (test en Tarea 5).
6. Campos con caracteres Unicode/emoji: la UI no parte el texto ni las iniciales (usar `nameInitial` equivalente si se necesita inicial de avatar) (test en Tarea 5).

---

### Tarea 1: Scaffolding de `web/`

**Files:**
- Create: `web/package.json`, `web/vite.config.ts`, `web/tsconfig.json`, `web/index.html`, `web/src/main.tsx`, `web/src/App.tsx`, `web/src/vite-env.d.ts`
- Test: `web/src/App.test.ts` (test placeholder de tipos) — no hay runner; la comprobación real es `npm run build`.

**Interfaces:**
- Consumes: nada del proyecto (nueva app).
- Produces: `App` con React Router y layout base, `api.ts` lo usan tareas siguientes.

- [ ] **Step 1: Crear scaffolding mínimo**
  - `package.json`: scripts `dev` (`vite --port 5173`), `build` (`tsc && vite build`), `preview`; deps `react`, `react-dom`, `react-router-dom`; devDeps `vite`, `@vitejs/plugin-react`, `typescript`, `@types/react`, `@types/react-dom`, `playwright-core`, fuentes `@fontsource/forum`, `@fontsource/marcellus`, `@fontsource/alegreya-sans`.
  - `vite.config.ts`: `plugins: [react()]`, `base: "/"`, `server.host: "127.0.0.1"`, `server.port: 5173`.
  - `tsconfig.json`: igual que `launcher/tsconfig.json` (target ES2022, JSX react-jsx, strict, noEmit).
  - `index.html`: título "Forge of Azeroth", `#root`, meta `viewport`, `lang="es"`.
  - `src/main.tsx`: monta `<BrowserRouter><App /></BrowserRouter>`.
  - `src/App.tsx`: `Routes` para `/`, `/cuenta`, `/descargar`, `/faq` y layout con nav/footer (contenido placeholder hasta tareas 2–3).
- [ ] **Step 2: Verificar build**
  - Run: `cd web && npm install && npm run build`. Expected: `✓ built` sin errores TS.

---

### Tarea 2: Landing completa

**Files:**
- Create: `web/src/pages/Landing.tsx`, `web/src/pages/Download.tsx`, `web/src/pages/Faq.tsx`, `web/src/components/Hero.tsx`, `web/src/components/HowToPlay.tsx`, `web/src/components/Features.tsx`, `web/src/components/RealmStatus.tsx`, `web/src/styles.css`, `web/public/branding/hero-art.svg`, `web/public/branding/logo-mark.svg`
- Modify: `web/src/App.tsx` (rutas ya listas con layout)
- Test: cubierto por Tarea 5 (sonda landing).

**Interfaces:**
- Consumes: `getHealth()` de Tarea 3 (`web/src/api.ts`).
- Produces: componentes de landing y `/descargar` con URL de GitHub Releases (constante `LAUNCHER_DOWNLOAD_URL` en `web/src/constants.ts`).

- [ ] **Step 1: Añadir `web/src/constants.ts`**
  - `SERVER_NAME = "Forge of Azeroth"`, `SERVER_TAGLINE = "Servidor progresivo de World of Warcraft 3.3.5a"`, `LAUNCHER_DOWNLOAD_URL = "https://github.com/CaptainJail/azerothcore-progressive-pelican/releases/latest/download/Forge%20of%20Azeroth_0.8.0_x64-setup.exe"`, `DISCORD_CONTACT = "Contacta al administrador en Discord"`, `API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? "/launcher-api").replace(/\/+$/, "")`.
- [ ] **Step 2: Landing**
  - `Hero`: logo propio, título, tagline, CTA primario `<Link to="/descargar">Descargar launcher</Link>` y secundario `<Link to="/cuenta">Crear cuenta</Link>`.
  - `HowToPlay`: 3 pasos numerados (descargar launcher → crear cuenta → elegir carpeta del cliente 3.3.5a y jugar).
  - `Features`: 6 tarjetas (progresión por fases, parches automáticos, tienda, Casa de Subastas, FOC solo con oro, mercado de personajes y amigos). Sin nombres de assets de Blizzard.
  - `RealmStatus`: estado del reino con `getHealth()`; texto "En línea · <realm> · API <version>" o "Sin conexión" con reintento.
  - `Download`: instrucciones Windows, botón `href={LAUNCHER_DOWNLOAD_URL}` con `rel="noreferrer"`, paso para elegir carpeta del cliente propio, aviso de firma (instalador sin Authenticode: "Windows puede avisar de editor desconocido").
  - `Faq`: requisitos, FOC solo con oro, RMT prohibido, recuperación por admin.
  - Footer: "No afiliado con Blizzard Entertainment" + año.
- [ ] **Step 3: Estilos propios**
  - Tokens: fondo oscuro, dorado y azul hielo (paleta del launcher), fuentes Forum/Marcellus/Alegreya Sans, `grid-template-columns: minmax(0, 1fr)` en contenedores apilados, tipografía fluida `clamp`, foco visible, `prefers-reduced-motion` respetado.
- [ ] **Step 4: Verificar**
  - Run: `npm run build` + `npm run preview`. Abrir `/`, `/descargar`, `/faq` y comprobar 1440/390 px sin desbordes.

---

### Tarea 3: API cliente y cuenta (login/registro/panel)

**Files:**
- Create: `web/src/api.ts`, `web/src/session.ts`, `web/src/pages/Account.tsx`, `web/src/components/LoginForm.tsx`, `web/src/components/RegisterForm.tsx`, `web/src/components/AccountPanel.tsx`, `web/src/components/ChangePasswordForm.tsx`
- Modify: `web/src/App.tsx` (ruta `/cuenta` ya creada en Tarea 1)
- Test: cubierto por Tarea 5 (sonda login/registro/panel).

**Interfaces:**
- Consumes: `API_BASE_URL`, `DISCORD_CONTACT` de Tarea 2.
- Produces:
  - `getHealth(): Promise<{ ok: boolean; service: string; version: string; game: string; realm: string }>`
  - `login(username, password): Promise<Session>` donde `Session = { token: string; expiresAt: number; account: { id: number; username: string; expansion: number; email: string | null } }`
  - `register(username, password, email?): Promise<{ id: number; username: string; expansion: number; email: string | null }>`
  - `listCharacters(token): Promise<CharacterSummary[]>` con campos `guid, name, level, race, class, online, money, xpIntoLevel, xpForNextLevel`
  - `getWallet(token): Promise<{ name: string; balance: number; reserved: number; enabled: boolean; iconUrl: string | null }>`
  - `changePassword(token, currentPassword, newPassword): Promise<void>`
  - `readSession(): Session | null`, `storeSession(s: Session): void`, `clearSession(): void`

- [ ] **Step 1: API cliente en `web/src/api.ts`**
  - `request(path, { token, method, body })`: `fetch(`${API_BASE_URL}/api/v1${path}`)` con `Content-Type: application/json` y `Authorization: Bearer <token>` si hay token; si `!res.ok` lanza `Error(json.error ?? "No se pudo contactar con el reino.")`; si 401, llama `clearSession()` y dispara evento `forja-web:unauthorized`.
  - Endpoints exactos: `GET /health`, `POST /accounts/login`, `POST /accounts/register`, `GET /characters`, `GET /economy/wallet`, `POST /accounts/change-password` (body camelCase `currentPassword`, `newPassword`).
- [ ] **Step 2: `web/src/session.ts`**
  - Clave `forja.web.session.v1`; `readSession()` devuelve `null` si `expiresAt * 1000 <= Date.now()` y en ese caso limpia la clave.
- [ ] **Step 3: Formularios**
  - `LoginForm`: usuario y contraseña, error visible con `role="alert"`, botón cargando; al éxito `storeSession()` y entra al panel.
  - `RegisterForm`: usuario (valida 4–16 alfanuméricos), contraseña (6–16 ASCII visibles sin espacios) con indicador de fuerza básico, repetir contraseña, email opcional, **campo honeypot oculto** (`website`) que si tiene valor no envía; al éxito hace login automático y entra al panel.
  - `AccountPanel`: perfil (`username`, `id`, expansión), personajes (nombre, nivel, raza/clase por id, oro con separadores, online), saldo FOC (`formatFoc(balance/100, 2)`), estado vacío si no hay personajes y si `wallet.enabled === false`, botones `Cambiar contraseña` y `Cerrar sesión` (limpia sesión y vuelve al login).
  - `ChangePasswordForm`: actual + nueva + repetir, usa `changePassword`, aviso si el token caduca (vuelve al login por evento `forja-web:unauthorized`).
  - `/cuenta` decide entre formulario y panel según `readSession()`; escucha el evento de sesión caducada.
- [ ] **Step 4: Verificar con API real**
  - Con `VITE_API_BASE_URL=https://coolify.weepluz.online/launcher-api npm run dev`: probar login/registro contra una cuenta de prueba del usuario o, si no hay, dejarlo cubierto por la sonda simulada de Tarea 5.

---

### Tarea 4: Dockerfile, nginx y README

**Files:**
- Create: `web/Dockerfile`, `web/nginx.conf`, `web/README.md`

- [ ] **Step 1: `web/Dockerfile` multi-etapa**
  - Etapa 1: `node:26-alpine AS build` → `npm ci`, `npm run build`.
  - Etapa 2: `nginx:1.27-alpine` → copia `web/dist/` a `/usr/share/nginx/html` y `web/nginx.conf` a `/etc/nginx/conf.d/default.conf`.
- [ ] **Step 2: `web/nginx.conf`**
  - `root /usr/share/nginx/html`, `try_files $uri $uri/ /index.html` (SPA), `location /launcher-api/ { proxy_pass http://launcher-api:3000/; proxy_set_header Host $host; proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for; }` (ajustar host/puerto al servicio real de Coolify; anotarlo en README).
  - Cabeceras: `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, CSP básica permitiendo self, data:, https: para imágenes.
- [ ] **Step 3: README**
  - Comandos dev/build, variables `VITE_API_BASE_URL`, despliegue Coolify (build Docker, dominio pendiente del usuario) y nota de que el launcher se descarga desde GitHub Releases.
- [ ] **Step 4: Verificar**
  - Run: `npm run build` y, si Docker está disponible, `docker build web -t forja-web`. Si no, revisar sintaxis del Dockerfile y nginx.conf.

---

### Tarea 5: Sonda E2E con API simulada

**Files:**
- Create: `web/scripts/ui-e2e.mjs`
- Modify: `web/package.json` (añade `"test:e2e": "node scripts/ui-e2e.mjs"`)

- [ ] **Step 1: E2E con Playwright-core y servidor mock**
  - Sirve `web/dist` y mock de la API con: health OK, registro 201, login OK con token, characters con 2 personajes (nombre largo y emoji), wallet OK, change-password OK, login con usuario inválido devuelve `{"error":"Usuario o contraseña incorrectos."}`.
  - Casos:
    1. Landing carga hero, 3 pasos, 6 tarjetas, estado "En línea", botón de descarga con URL de GitHub Releases.
    2. Registro con contraseñas que no coinciden: error local sin POST.
    3. Registro correcto → login automático → panel con personajes y saldo `999.999.999,00 FOC` sin `undefined`/`NaN`.
    4. Cambio de contraseña correcto.
    5. Logout vuelve al formulario.
    6. Login inválido muestra el mensaje del backend.
    7. Con token expirado en `localStorage`, `/cuenta` vuelve al login.
    8. A 390 px ningún elemento sale del viewport en landing ni en panel (excluir contenedores con scroll propio).
    9. Inicial de avatar no parte el emoji (si se usa inicial en el panel).
  - Run: `npm run build && npm run test:e2e`. Expected: `WEB_E2E_OK` y todos los casos PASS.

---

## Verificación final

- `npm run build` en `web/` sin errores TS.
- `npm run test:e2e` en verde.
- Revisión visual de landing y cuenta a 1440, 390 y 320 px.
- No se modificó `launcher/` ni `services/`.
