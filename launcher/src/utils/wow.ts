const RACES: Record<number, string> = {
  1: "Humano", 2: "Orco", 3: "Enano", 4: "Elfo de la noche", 5: "No-muerto", 6: "Tauren",
  7: "Gnomo", 8: "Trol", 9: "Goblin", 10: "Elfo de sangre", 11: "Draenei",
};

const CLASSES: Record<number, string> = {
  1: "Guerrero", 2: "Paladín", 3: "Cazador", 4: "Pícaro", 5: "Sacerdote", 6: "Caballero de la Muerte",
  7: "Chamán", 8: "Mago", 9: "Brujo", 11: "Druida",
};

const CLASS_COLORS: Record<number, string> = {
  1: "#c79c6e", 2: "#f58cba", 3: "#abd473", 4: "#fff569", 5: "#ffffff",
  6: "#c41f3b", 7: "#0070de", 8: "#69ccf0", 9: "#9482c9", 11: "#ff7d0a",
};

export function raceName(race?: number | null): string {
  return race ? RACES[race] ?? `Raza ${race}` : "Raza desconocida";
}

export function className(cls?: number | null): string {
  return cls ? CLASSES[cls] ?? `Clase ${cls}` : "Clase desconocida";
}

export function classColor(cls?: number | null): string {
  return (cls && CLASS_COLORS[cls]) || "var(--gold-bright)";
}

const EQUIPMENT_SLOTS: Record<number, string> = {
  0: "Cabeza", 1: "Cuello", 2: "Hombros", 3: "Camisa", 4: "Pecho", 5: "Cintura", 6: "Piernas", 7: "Pies",
  8: "Muñecas", 9: "Manos", 10: "Anillo", 11: "Anillo", 12: "Abalorio", 13: "Abalorio", 14: "Espalda",
  15: "Arma principal", 16: "Mano secundaria", 17: "A distancia", 18: "Tabardo", 19: "Tabardo",
};

export function equipmentSlotName(slot: number): string {
  return EQUIPMENT_SLOTS[slot] ?? `Ranura ${slot}`;
}

export type FactionKey = "alliance" | "horde";

const ALLIANCE_RACES = new Set([1, 3, 4, 7, 11]);
const HORDE_RACES = new Set([2, 5, 6, 8, 10]);

/** Facción jugable según la raza de Wrath of the Lich King (3.3.5a). */
export function factionOfRace(race?: number | null): FactionKey | null {
  if (!race) return null;
  if (ALLIANCE_RACES.has(race)) return "alliance";
  if (HORDE_RACES.has(race)) return "horde";
  return null;
}
