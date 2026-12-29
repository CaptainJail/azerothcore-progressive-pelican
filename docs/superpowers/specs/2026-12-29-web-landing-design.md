# Diseño: web pública de Forge of Azeroth (landing + cuenta)

## Intención
Dar al servidor (~200 jugadores) una página pública con landing, descarga del launcher desde GitHub Releases y cuenta de jugador (login/registro/panel), sin backend nuevo.

## Restricciones
- Carpeta nueva `web/` (hermana de `launcher/` y `services/`), estática.
- API existente en `services/launcher-api` (login, registro, cambio de contraseña, personajes, wallet FOC, health). CORS permisivo ya configurado.
- No usar assets/marca de Blizzard: identidad propia, arte propio.
- FOC solo se obtiene con oro del juego; RMT prohibido entre jugadores.
- URL pública pendiente del usuario. Descarga del launcher desde GitHub Releases.
- Sin backend nuevo. Recuperación de contraseña: texto de contacto con admin (el backend solo genera códigos por admin).

## Enfoques considerados
- **Elegido**: Vite + React + TypeScript, sitio estático en `web/`, despliegue con nginx en Coolify con proxy inverso `/launcher-api/` al backend. Mismo toolchain que `launcher/`, sin SSR.
- Descartado: HTML plano (difícil de mantener con login/panel) y SSR/Next (innecesario).

## Partes
- **Landing**: hero con identidad propia y dos CTA (descargar launcher, crear cuenta); cómo jugar en 3 pasos; características (progresión, parches, tienda, subastas, FOC, mercado de personajes, amigos); estado del reino en vivo vía `GET /api/v1/health`; descargas desde GitHub Releases; FAQ (requisitos Windows + cliente 3.3.5a propio, FOC sin dinero real, RMT prohibido); aviso legal de no afiliación.
- **Cuenta**: login (`POST /api/v1/accounts/login`), registro (`POST /api/v1/accounts/register`: usuario 4–16 alfanuméricos, contraseña 6–16 ASCII visible, email opcional), panel con perfil, personajes (`GET /api/v1/characters`), saldo FOC (`GET /api/v1/economy/wallet`), cambio de contraseña (`POST /api/v1/accounts/change-password`) y logout. Token en `localStorage` con `expiresAt`.
- **Recuperar contraseña**: texto de contacto con admin (sin endpoint público por ahora).

## Decisiones del constructor
- Estructura: `web/` con `src/`, `public/branding`, `vite.config.ts`, `package.json`, `Dockerfile` nginx.
- Rutas con React Router: `/`, `/cuenta`, `/descargar`, `/faq`.
- API pequeña en `web/src/api.ts`; token en `localStorage` con comprobación de caducidad.
- Honeypot en el formulario de registro contra bots; Turnstile solo si hay abuso.
- Verificación: `npm run build` + sonda Playwright contra API simulada (login/registro/panel/landing).

## Lo que queda fuera
- URL pública (la decide el usuario después).
- Endpoint público de recuperación de contraseña (fase posterior, requiere backend).
- No se toca el launcher ni el backend.
