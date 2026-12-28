import type { CharacterAppearance as ViewerCharacterAppearance, M2Instance } from "@roboto_/wotlk-viewer-core";
import type { CharacterAppearance, CharacterMarketAppearance, CharacterMarketAppearanceItem } from "../types";

interface GeosetCapableInstance {
  geosetFilter?: (id: number) => boolean;
  model: { skin: { submeshes: { id: number }[] } };
}

/**
 * CharacterBuilder elige la variante de botas según el equipo, pero no activa la pieza del pie
 * (geoset 505 en todas las razas: piel descalza o base del calzado). Sin ella las piernas
 * quedan cortadas en el tobillo. Se añade la variante más alta del grupo 5 sin ocultar el resto.
 */
export function showCharacterFeet(instance: M2Instance): void {
  const target = instance as unknown as GeosetCapableInstance;
  const submeshes = target.model?.skin?.submeshes;
  if (!submeshes || typeof target.geosetFilter !== "function") return;
  let feetId = 0;
  for (const submesh of submeshes) {
    if (Math.floor(submesh.id / 100) === 5 && submesh.id > feetId) feetId = submesh.id;
  }
  if (!feetId) return;
  const previous = target.geosetFilter;
  instance.setGeosetFilter((id) => {
    // La variante 501 (pierna sin pie) se superpone con la pieza completa: se sustituye por ella.
    if (id === 501 && feetId !== 501) return false;
    return previous(id) || id === feetId;
  });
}

function toNumber(value: unknown, fallback = 0): number {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
}

function normalizeItems(raw: unknown): Array<{ slot: number; itemEntry: number }> {
  if (!Array.isArray(raw)) return [];
  const items: Array<{ slot: number; itemEntry: number }> = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const slot = Number((item as { slot?: unknown }).slot);
    const itemEntry = Number((item as { itemEntry?: unknown }).itemEntry);
    if (Number.isFinite(slot) && Number.isFinite(itemEntry) && itemEntry > 0) items.push({ slot, itemEntry });
  }
  return items;
}

/** Normaliza la apariencia de un personaje propio; nunca lanza aunque la API omita campos. */
export function normalizeCharacterAppearance(raw: Partial<CharacterAppearance> | null | undefined): CharacterAppearance {
  const source = raw ?? {};
  return {
    guid: toNumber(source.guid),
    race: toNumber(source.race),
    gender: toNumber(source.gender),
    class: toNumber(source.class),
    skin: toNumber(source.skin),
    face: toNumber(source.face),
    hairStyle: toNumber(source.hairStyle),
    hairColor: toNumber(source.hairColor),
    facialStyle: toNumber(source.facialStyle),
    items: normalizeItems(source.items),
    portraitHash: typeof source.portraitHash === "string" ? source.portraitHash : "",
  };
}

function normalizeMarketItem(raw: unknown): CharacterMarketAppearanceItem | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Partial<CharacterMarketAppearanceItem>;
  const slot = Number(item.slot);
  const itemEntry = Number(item.itemEntry);
  if (!Number.isFinite(slot) || !Number.isFinite(itemEntry) || itemEntry <= 0) return null;
  const iconName = typeof item.iconName === "string" ? item.iconName.toLowerCase().replace(/[^a-z0-9_]/g, "") || null : null;
  const displayId = Number(item.displayId);
  return {
    slot,
    itemEntry,
    name: typeof item.name === "string" && item.name.trim() ? item.name : `Objeto #${itemEntry}`,
    quality: Math.max(0, toNumber(item.quality)),
    itemLevel: Math.max(0, toNumber(item.itemLevel)),
    displayId: Number.isFinite(displayId) && displayId > 0 ? displayId : null,
    iconName,
  };
}

/** Normaliza la apariencia y el equipo de una publicación del mercado. */
export function normalizeMarketAppearance(raw: Partial<CharacterMarketAppearance> | null | undefined): CharacterMarketAppearance {
  const source = raw ?? {};
  const items = Array.isArray(source.items)
    ? source.items.map(normalizeMarketItem).filter((item): item is CharacterMarketAppearanceItem => item !== null)
    : [];
  return {
    guid: toNumber(source.guid),
    race: toNumber(source.race),
    gender: toNumber(source.gender),
    class: toNumber(source.class),
    skin: toNumber(source.skin),
    face: toNumber(source.face),
    hairStyle: toNumber(source.hairStyle),
    hairColor: toNumber(source.hairColor),
    facialStyle: toNumber(source.facialStyle),
    items,
    portraitHash: typeof source.portraitHash === "string" ? source.portraitHash : "",
  };
}

/** Convierte la apariencia de la API al formato que consume el visor 3D. */
export function toViewerAppearance(source: CharacterMarketAppearance | CharacterAppearance): ViewerCharacterAppearance {
  return {
    race: toNumber(source?.race),
    gender: toNumber(source?.gender) as ViewerCharacterAppearance["gender"],
    classId: toNumber(source?.class),
    skin: toNumber(source?.skin),
    face: toNumber(source?.face),
    hairStyle: toNumber(source?.hairStyle),
    hairColor: toNumber(source?.hairColor),
    facialStyle: toNumber(source?.facialStyle),
    items: normalizeItems(source?.items).map((item) => ({ slot: item.slot as never, itemEntry: item.itemEntry })),
    sheathed: true,
  };
}
