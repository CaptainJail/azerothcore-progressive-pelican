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
  appName: "Forja del Reino",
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
    /** null = sello vectorial incluido. Para usar tu logo: "/branding/logo.png". */
    src: null as string | null,
    alt: "Sello de Forja del Reino",
  },
  colors: {
    /** Fondo general de la aplicación. */
    background: "#090d15",
    /** Fondo de tarjetas y paneles. */
    surface: "#182131",
    /** Superficie elevada, inputs y tarjetas. */
    surfaceRaised: "#222d40",
    /** Color de acento: títulos, bordes, iconos y adornos. */
    accent: "#dcb46e",
    /** Acento claro para títulos destacados y hover. */
    accentBright: "#f4d89a",
    /** Color de los botones principales. */
    primary: "#a23c2b",
    /** Botón principal en hover. */
    primaryHover: "#d86446",
    /** Texto principal. */
    text: "#ebe2ce",
    /** Texto secundario y explicaciones. */
    muted: "#b2aa97",
    /** Verde de estados en línea / éxito. */
    success: "#81c99e",
    /** Rojo de errores / estados offline. */
    danger: "#f08a73",
  },
  backgrounds: {
    auth: {
      image: "",
      color: "#080c14",
      overlay:
        "radial-gradient(ellipse 65% 80% at 12% 16%, rgba(155, 73, 45, 0.15), transparent 60%), radial-gradient(ellipse 60% 70% at 86% 90%, rgba(45, 69, 105, 0.28), transparent 62%)",
    } satisfies BrandBackground,
    brand: {
      image: "",
      color: "#0b111a",
      overlay:
        "radial-gradient(ellipse 65% 60% at 16% 60%, rgba(170, 83, 43, 0.13), transparent 68%), repeating-linear-gradient(115deg, transparent 0 78px, rgba(210, 163, 94, 0.035) 78px 79px), repeating-linear-gradient(25deg, transparent 0 130px, rgba(210, 163, 94, 0.028) 130px 131px)",
    } satisfies BrandBackground,
    app: {
      image: "",
      color: "#090d15",
      overlay:
        "radial-gradient(ellipse 50% 60% at 92% 0%, rgba(50, 76, 117, 0.2), transparent 68%), radial-gradient(ellipse 48% 54% at 12% 100%, rgba(151, 67, 40, 0.12), transparent 70%)",
    } satisfies BrandBackground,
    hero: {
      image: "",
      color: "#1b2638",
      overlay:
        "radial-gradient(ellipse 55% 80% at 88% 42%, rgba(162, 71, 39, 0.17), transparent 68%), repeating-linear-gradient(120deg, transparent 0 55px, rgba(237, 203, 146, 0.04) 55px 56px), repeating-linear-gradient(30deg, transparent 0 82px, rgba(237, 203, 146, 0.03) 82px 83px)",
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
  set("--muted-2", mix(colors.muted, 62, colors.background));
  set("--success", colors.success);
  set("--danger", colors.danger);

  set("--panel-top", mix(colors.surface, 92, colors.background));
  set("--panel-bottom", mixBackground(92));
  set("--field-top", mixBackground(96, colors.surface));
  set("--field-bottom", mixBackground(97));
  set("--line-soft", mix(colors.accent, 15, "transparent"));
  set("--gold-wash", mix(colors.accent, 8, "transparent"));
  set("--ember-wash", mix(colors.primary, 26, "transparent"));
  set("--muted-wash", mix(colors.muted, 8, "transparent"));

  const composeBackground = (entry: BrandBackground): string => {
    const layers: string[] = [];
    if (entry.overlay.trim()) layers.push(entry.overlay.trim());
    if (entry.image.trim()) layers.push(`url("${entry.image.trim()}")`);
    layers.push("none");
    return layers.join(", ");
  };

  for (const name of ["auth", "brand", "app", "hero"] as const) {
    const entry = backgrounds[name];
    set(`--bg-${name}`, composeBackground(entry));
    set(`--bg-${name}-color`, entry.color);
  }

  root.dataset.brand = BRANDING.appName.toLowerCase().replace(/\s+/g, "-");
  if (typeof document !== "undefined") {
    document.title = BRANDING.appName;
  }
}
