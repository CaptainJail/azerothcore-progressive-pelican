/**
 * MARCA DEL LAUNCHER — archivo único para personalizar el aspecto.
 *
 * Cambia los textos, el logo, los colores y los fondos aquí.
 * - Logo: coloca tu archivo en `public/branding/logo.png` y pon `logo.src: "/branding/logo.png"`.
 *   Si `logo.src` es `null`, se dibuja el sello vectorial incluido.
 * - Fondos: coloca tus imágenes en `public/branding/` y usa, por ejemplo,
 *   `image: "/branding/fondo-auth.jpg"`. El `overlay` deja el texto legible.
 * - Colores: los botones, paneles, bordes y estados se calculan a partir de estos valores.
 *
 * Después de editar este archivo: `npm run build` (o `npm run tauri dev` en desarrollo).
 */
export interface BrandBackground {
  /** Ruta pública de la imagen, p. ej. "/branding/fondo-auth.jpg". Vacío = sin imagen. */
  image: string;
  /** Capas CSS opcionales (gradientes) que van por encima de la imagen. */
  overlay: string;
  /** Color base cuando no hay imagen o donde la imagen no llega. */
  color: string;
}

export const BRANDING = {
  /** Nombre que aparece en la interfaz, la ventana y el instalador. */
  appName: "Forge of Azeroth",
  /** Nombre que se muestra como reino. */
  realmName: "Reino Progresivo",
  gameLabel: "World of Warcraft · Wrath of the Lich King 3.3.5a",
  eyebrow: "Reino privado · Wrath of the Lich King",
  headline: {
    kicker: "La forja está encendida",
    line1: "Tu próxima leyenda",
    line2: "no se descarga.",
    accent: "Se forja.",
  },
  tagline: "Un único acceso para tu cuenta del reino, tu cliente de juego y todo lo que viene después. Sin lanzadores prestados, sin atajos.",
  logo: {
    /** Icono principal de la aplicación; también se usa como favicon y logo de la interfaz. */
    src: "/app-icon.png" as string | null,
    alt: "Icono de Forge of Azeroth",
  },
  colors: {
    /** Fondo general de la aplicación. */
    background: "#070b12",
    /** Fondo de tarjetas y paneles. */
    surface: "#0f1826",
    /** Superficie elevada, inputs y tarjetas. */
    surfaceRaised: "#182538",
    /** Color de acento: títulos, bordes, iconos y adornos. */
    accent: "#c9a25e",
    /** Acento claro para títulos destacados y hover. */
    accentBright: "#f0d49a",
    /** Color de los botones principales. */
    primary: "#9d2f22",
    /** Botón principal en hover. */
    primaryHover: "#c9482f",
    /** Texto principal. */
    text: "#efe6d4",
    /** Texto secundario y explicaciones. */
    muted: "#a9a696",
    /** Verde de estados en línea / éxito. */
    success: "#7fd0a0",
    /** Rojo de errores / estados offline. */
    danger: "#f07c63",
    /** Azul de escarcha: información, foco y detalles del reino helado. */
    ice: "#7fb8dc",
    /** Escarcha clara para textos y brillos fríos. */
    iceBright: "#cfe9fa",
  },
  backgrounds: {
    auth: {
      image: "/branding/hero-art.svg",
      color: "#04070d",
      overlay:
        "linear-gradient(90deg, rgba(4, 7, 13, 0.5) 0%, rgba(4, 7, 13, 0.12) 36%, rgba(4, 7, 13, 0.42) 64%, rgba(4, 7, 13, 0.86) 100%), linear-gradient(180deg, rgba(4, 7, 13, 0.22) 0%, rgba(4, 7, 13, 0) 32%, rgba(4, 7, 13, 0.55) 100%)",
    } satisfies BrandBackground,
    brand: {
      image: "/branding/hero-art.svg",
      color: "#04070d",
      overlay:
        "linear-gradient(90deg, rgba(4, 7, 13, 0.62) 0%, rgba(4, 7, 13, 0.28) 55%, rgba(4, 7, 13, 0.7) 100%)",
    } satisfies BrandBackground,
    app: {
      image: "/branding/hero-art.svg",
      color: "#05090f",
      overlay:
        "linear-gradient(180deg, rgba(5, 9, 16, 0.88) 0%, rgba(5, 9, 16, 0.8) 42%, rgba(5, 9, 16, 0.92) 100%), radial-gradient(ellipse 70% 60% at 78% 0%, rgba(70, 122, 164, 0.14), transparent 70%)",
    } satisfies BrandBackground,
    hero: {
      /** Vacío = el panel de inicio deja ver el video de fondo. Con una ruta, usa esa imagen. */
      image: "",
      color: "#050a12",
      overlay:
        "linear-gradient(90deg, rgba(4, 7, 13, 0.9) 0%, rgba(4, 7, 13, 0.62) 36%, rgba(4, 7, 13, 0.14) 64%, rgba(4, 7, 13, 0.3) 100%), linear-gradient(180deg, rgba(4, 7, 13, 0.4) 0%, rgba(4, 7, 13, 0) 28%, rgba(4, 7, 13, 0.86) 100%)",
    } satisfies BrandBackground,
  },
} as const;

type BrandRoot = Pick<HTMLElement, "style" | "dataset">;

function mix(color: string, percent: number, backdrop: string): string {
  return `color-mix(in srgb, ${color} ${percent}%, ${backdrop})`;
}

/** Aplica la paleta y los fondos como variables CSS antes del primer render. */
export function applyBranding(root: BrandRoot = document.documentElement): void {
  const { colors, backgrounds } = BRANDING;
  const set = (name: string, value: string) => root.style.setProperty(name, value);
  const mixBackground = (percent: number, backdrop = "transparent") => mix(colors.background, percent, backdrop);

  set("--ink", colors.background);
  set("--ink-2", mix(colors.background, 84, colors.surface));
  set("--stone", colors.surface);
  set("--stone-2", colors.surfaceRaised);
  set("--stone-3", mix(colors.surfaceRaised, 78, colors.accent));
  set("--line", mix(colors.accent, 24, "transparent"));
  set("--line-strong", mix(colors.accent, 54, "transparent"));
  set("--gold", colors.accent);
  set("--gold-bright", colors.accentBright);
  set("--gold-deep", mix(colors.accent, 55, colors.background));
  set("--ember", colors.primary);
  set("--ember-bright", colors.primaryHover);
  set("--ember-deep", mix(colors.primary, 62, colors.background));
  set("--ember-light", mix(colors.primary, 74, colors.text));
  set("--text", colors.text);
  set("--muted", colors.muted);
  set("--muted-2", mix(colors.muted, 80, colors.background));
  set("--success", colors.success);
  set("--danger", colors.danger);
  set("--ice", colors.ice);
  set("--ice-bright", colors.iceBright);
  set("--ice-deep", mix(colors.ice, 42, colors.background));
  set("--ice-wash", mix(colors.ice, 10, "transparent"));
  set("--line-ice", mix(colors.ice, 22, "transparent"));

  set("--panel-top", mix(colors.surface, 92, colors.background));
  set("--panel-bottom", mixBackground(92));
  set("--field-top", mixBackground(96, colors.surface));
  set("--field-bottom", mixBackground(97));
  set("--line-soft", mix(colors.accent, 15, "transparent"));
  set("--gold-wash", mix(colors.accent, 8, "transparent"));
  set("--ember-wash", mix(colors.primary, 26, "transparent"));
  set("--muted-wash", mix(colors.muted, 8, "transparent"));

  const composeBackground = (entry: BrandBackground, fallbackImage = ""): string => {
    const image = entry.image.trim() || fallbackImage.trim();
    const layers: string[] = [];
    if (entry.overlay.trim()) layers.push(entry.overlay.trim());
    if (image) layers.push(`url("${image}")`);
    layers.push("none");
    return layers.join(", ");
  };

  for (const name of ["auth", "brand", "app", "hero"] as const) {
    const entry = backgrounds[name];
    // El panel de inicio sin imagen propia cae al arte de la app (p. ej. con movimiento reducido).
    set(`--bg-${name}`, composeBackground(entry, name === "hero" ? backgrounds.app.image : ""));
    set(`--bg-${name}-color`, entry.color);
  }

  root.dataset.brand = BRANDING.appName.toLowerCase().replace(/\s+/g, "-");
  if (typeof document !== "undefined") {
    document.title = BRANDING.appName;
  }
}
