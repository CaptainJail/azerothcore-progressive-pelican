# Forja del Reino — Launcher

Launcher de escritorio del reino progresivo: crea y usa tu cuenta del servidor, prepara el cliente para los parches y sirve de base para la tienda de monturas.

## Stack

- **Tauri 2** + **Rust** (`src-tauri`): comandos de red, comprobación de puertos del reino y diálogo nativo de carpeta.
- **React + TypeScript + Vite** (`src`): interfaz.
- **API Rust/Axum** en `services/launcher-api`: registro y login contra `acore_auth`, más listado de personajes.
- Sin `PlayerModel` ni código de addon: el diseño visual es propio del launcher.

## Ejecutar en desarrollo

```powershell
cd launcher
npm install
npm run dev            # interfaz en http://127.0.0.1:1420
npm run tauri dev      # app de escritorio
```

La API se configura en **Ajustes** o con `VITE_API_BASE_URL` al compilar. Por defecto es `http://127.0.0.1:8090`.

## Compilar

```powershell
npm run build
npm run tauri build
```

El binario de desarrollo queda en `src-tauri/target/debug/forja-launcher.exe`.

## Registro y login

- El launcher llama a la API del VPS; nunca habla directo con MySQL ni guarda la contraseña.
- `POST /api/v1/accounts/register` valida, normaliza y crea la cuenta en `acore_auth.account` con **SRP6** (salt/verifier compatibles con AzerothCore 3.3.5a), expansión WotLK y filas iniciales de `realmcharacters`.
- `POST /api/v1/accounts/login` verifica el verifier SRP6 y devuelve un token de sesión de 24 h en memoria.
- `GET /api/v1/characters` usa el token para consultar `acore_characters.characters`.
- El token se guarda en `localStorage`; al cambiar la URL de la API se cierra la sesión.

## Estados actuales

- **Registro, login, consulta de cuenta y personajes:** implementados.
- **Selección de carpeta del cliente:** implementada con diálogo nativo.
- **Parches y tienda:** pantallas preparadas; la descarga/aplicación de parches y el catálogo de monturas se conectan en la siguiente fase.

## Créditos de skills

La dirección de interfaz siguió las skills OpenCode instaladas en el equipo: `ponytail` (soluciones mínimas), `frontend-design` (lenguaje visual y revisión renderizada), `token-efficiency` y `verification-before-completion`.
