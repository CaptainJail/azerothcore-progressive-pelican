# Rediseño visual de `web/` al estilo del launcher

**Objetivo:** que la web pública parezca del mismo producto que el launcher: oscura, medieval sobria, dorada y de hielo, con tipografía Forum/Marcellus y tarjetas "relic". Sin aspecto genérico de plantilla ni de IA.

## Dirección de diseño

1. **Mismo lenguaje que `launcher/`**, no un sistema nuevo: paleta `--ink #070b12`, `--stone #0f1826`, `--gold #c9a25e`, `--gold-bright #f0d49a`, `--ice #7fb8dc`, `--ember #9d2f22`, `--text #efe6d4`, `--muted #a9a696`, bordes `rgba(127,184,220,0.18)` y dorados al 44%.
2. **Tipografía del launcher**: `@fontsource/forum` (títulos grandes), `@fontsource/marcellus` (titulares), `@fontsource/alegreya-sans` (texto) y `@fontsource/cinzel-decorative` solo para la marca/hero. Cuerpo 17 px, títulos con `text-wrap: balance`.
3. **Motivos visuales del launcher**: paneles con degradado `#101a28 → #080d15`, esquinas en escuadra doradas en el hero, borde interno con brillo superior, sombra `0 12px 32px rgba(0,0,0,.36)`, botón primario **ember** (`linear-gradient(180deg,#c9482f,#9d2f22,#7a241b)`), botones quiet oscuros, pestañas doradas, "wax seals" y tarjetas relic con icono de línea.
4. **Iconos de línea reales** (`@iconify/react` + `@iconify-json/game-icons`, los mismos que `MedievalIcon` del launcher) en vez de emojis. Cero emoji en UI.
5. **Contenido en lenguaje llano**: una idea dominante por sección, CTA claro, sin párrafos largos ni promesas inventadas. No añadir secciones vacías ni "features" de relleno.
6. **Arte propio**: mantener `logo-mark.svg`, reforzar `hero-art.svg` con escena de forja (siluetas de montañas, marco dorado, esquinas, embers discretos) sin assets de Blizzard ni estilo stock. Movimiento solo fade/sutil y desactivado con `prefers-reduced-motion`.

## Tareas

### Tarea 1: Tokens y base compartida
- Crear `web/src/styles/tokens.css` con la paleta, radios, sombras y escalas tipográficas del launcher (mismos nombres de variables cuando sea posible: `--gold`, `--gold-bright`, `--ice`, `--ember`, `--text`, `--muted`, `--radius-sm/md/lg`, `--shadow-card`, `--focus-ring`).
- Reescribir `web/src/styles.css` para consumir esos tokens y eliminar los valores inventados actuales (nuevo dorado, fondos `rgba(17,26,42,.86)` distintos del launcher).
- Añadir dependencias `@iconify/react` y `@iconify-json/game-icons` en `web/package.json` y componente `web/src/components/MedievalIcon.tsx` equivalente al del launcher (name, size, className).
- Verificación: `npm run build` y sonda visual del shell base.

### Tarea 2: Componentes compartidos del kit visual
- `web/src/components/ui/Panel.tsx`: panel con degradado, borde, esquina interna opcional `framed` (escuadras) y `eyebrow` + icono.
- `web/src/components/ui/Button.tsx`: variantes `primary` (ember), `quiet`, `icon`, `small`, con estado `loading` (spinner) y `:disabled`.
- `web/src/components/ui/SectionIntro.tsx`: eyebrow + título + descripción con la jerarquía del launcher (texto pequeño superior, título grande serif).
- `web/src/components/ui/WaxSeal.tsx`: sello redondo dorado/rojo para estados ("En línea", "Sin FOC por dinero").
- `web/src/components/ui/StepsPath.tsx`: pasos numerados conectados por línea/progreso como `.home-path` del launcher.
- `web/src/components/ui/SignalList.tsx`: lista de señales (servicio, autenticación, mundo, cliente) con puntos de estado.
- Verificación: Storybook no requerido; revisión visual de cada componente en la landing a 1440/390 px.

### Tarea 3: Landing al estilo del launcher
- `web/src/components/Hero.tsx`: marco con escuadras doradas, kicker con icono medieval, título serif grande con parte dorada ("Forja tu camino en Azeroth"), lede corta, CTA ember + quiet, y `hero-art.svg` mejorado con marco propio.
- `web/src/components/RealmStatus.tsx`: señales del reino como lista con iconos (servicio del launcher, autenticación, mundo, cliente) y sello "Todo listo"/"Sin conexión".
- `web/src/components/HowToPlay.tsx`: pasos conectados con `StepsPath` y CTA por paso.
- `web/src/components/Features.tsx`: tarjetas relic con `MedievalIcon` (mapa, yunque, monedas, espada, pergamino, casco), sin emojis.
- `web/src/pages/Landing.tsx`: banda CTA final con marco y botones.
- Verificación: comparación antes/después en 1440, 1024, 390 y 320 px.

### Tarea 4: Descargar, FAQ y cuenta coherentes
- `web/src/pages/Download.tsx`: tarjeta "Cliente del reino" con icono, requisitos, botón ember grande, nota de firma, checklist de instalación con pasos numerados.
- `web/src/pages/Faq.tsx`: acordeón `<details>/<summary>` estilizado con borde dorado y foco accesible, en vez de tarjetas sueltas.
- `web/src/components/AccountPanel.tsx`: cabecera con runa de avatar y sello de cuenta, tarjetas de personajes con avatar runa e iconos, cartera con moneda `FocCoin` equivalente y tabular-nums en importes, botones quiet del launcher.
- `web/src/components/LoginForm.tsx`, `RegisterForm.tsx`, `ChangePasswordForm.tsx`: campos oscuros con foco dorado y mensajes de error/notificación como el launcher.
- `web/src/components/Layout.tsx`: header con marca, navegación tipo tabs del launcher, footer con marca pequeña y aviso legal.
- Verificación: sonda de estados (login, registro, panel, cartera caída, sesión caducada) siguiendo los tests existentes.

### Tarea 5: Regresión visual y accesibilidad
- Actualizar `web/scripts/ui-e2e.mjs`: conservar los 14 casos y añadir aserciones de ausencia de emoji en controles, foco visible, hero con esquinas y descarga con botón primario.
- Sonda de capturas antes/después (1440, 1024, 390, 320) en landing, descargar, FAQ, login y panel.
- `npm run build`, `npm run test:e2e`, sin desbordes ni errores JS.
- Commit en rama `2026-12-29-web-landing`: `feat(web): match launcher visual identity`.

## Fuera de alcance
- No tocar API, backend ni comportamiento de sesión.
- No usar assets de Blizzard ni fotos de stock.
- No añadir animaciones complejas, WebGL, video de fondo ni librerías de UI genéricas.
