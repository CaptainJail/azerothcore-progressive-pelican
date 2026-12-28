import { BRANDING } from "./branding";
import type { Section } from "./types";

export const APP_VERSION = "0.8.0";
export const SERVER_NAME = BRANDING.appName;
export const REALM_LABEL = BRANDING.realmName;
export const GAME_LABEL = BRANDING.gameLabel;

export const EXPANSION_NAMES: Record<number, string> = {
  0: "Classic",
  1: "The Burning Crusade",
  2: "Wrath of the Lich King",
};

export const SECTION_META: Record<Section, { label: string; subtitle: string }> = {
  home: { label: "Inicio", subtitle: "El estado de tu cuenta y del reino" },
  patches: { label: "Juego y parches", subtitle: "Descarga el cliente o actualiza con parches" },
  shop: { label: "Tienda", subtitle: "Monturas del reino" },
  economy: { label: "FOC", subtitle: "Cartera y cambio de divisa" },
  inventory: { label: "Inventario", subtitle: "Objetos del personaje y Casa de Subastas" },
  characterMarket: { label: "Personajes", subtitle: "Compra y venta de personajes con FOC" },
  account: { label: "Cuenta", subtitle: "Credenciales y personajes" },
  settings: { label: "Ajustes", subtitle: "Conexión y carpeta del juego" },
  admin: { label: "Administración", subtitle: "Catálogo y pedidos del reino" },
};
