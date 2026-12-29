# Web pública de Forge of Azeroth

Landing del servidor + cuenta de jugador (login, registro, personajes, cartera FOC, cambio de contraseña), estática con Vite + React + TypeScript. **Sin backend nuevo**: consume la API existente de `services/launcher-api`.

## Desarrollo

```bash
cd web
npm install
npm run dev            # http://127.0.0.1:5173
```

La URL de la API se define con `VITE_API_BASE_URL` (por defecto `/launcher-api`, para que la web y la API compartan origen vía nginx):

```bash
# Probar contra el backend público existente:
$env:VITE_API_BASE_URL = "https://coolify.weepluz.online/launcher-api"
npm run dev
```

## Verificación

```bash
npm run build
npm run test:e2e       # Playwright contra una API simulada (no usa cuentas reales)
```

## Despliegue (Coolify)

`Dockerfile` multi-etapa: compila con Node 26 y sirve `dist/` con `nginx:1.27-alpine`.

- `web/nginx.conf`: SPA (`try_files ... /index.html`) y proxy inverso `/launcher-api/` al backend.
- **Ajusta `proxy_pass http://launcher-api:3000/`** al nombre/host real del servicio `launcher-api` en tu red de Coolify.
- La URL pública del sitio se define al crear el recurso en Coolify (pendiente del usuario).
- El launcher se descarga desde GitHub Releases (`LAUNCHER_DOWNLOAD_URL` en `src/constants.ts`).

## Convenciones

- Identidad propia: no usar assets ni marca de Blizzard.
- FOC solo con oro del juego; el sitio no vende moneda ni personajes por dinero real.
- Recuperación de contraseña: texto de contacto con el admin (los códigos se emiten manualmente por ahora).

## Sesión y seguridad

- La sesión es Bearer de `services/launcher-api`; **por defecto vive solo en memoria** y se pierde al recargar. El checkbox "Recordar sesión en este equipo" la guarda en `localStorage` (`forja.web.session.v1`) con `expiresAt`. Un 401 o la caducidad devuelve al login con aviso.
- La persistencia es opcional y nunca bloquea el login si `localStorage` está bloqueado o lleno.
- El honeypot del registro es solo cliente. **Limitación conocida:** el backend no valida honeypot ni aplica rate limiting al registro público; conviene añadirlo en `services/launcher-api` en una fase posterior (fuera del alcance "sin backend nuevo").
- En producción se sirve todo bajo el mismo origen (nginx con `/launcher-api/`), así que `connect-src 'self'` de la CSP funciona. Si compilas con `VITE_API_BASE_URL` externo, amplía `connect-src` en `nginx.conf`.
