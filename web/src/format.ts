export function moneyParts(copperValue: number): { gold: number; silver: number; copper: number } {
  const copper = Math.max(0, Math.floor(Number.isFinite(copperValue) ? copperValue : 0));
  return { gold: Math.floor(copper / 10000), silver: Math.floor((copper % 10000) / 100), copper: copper % 100 };
}

export function formatMoney(copperValue: number): string {
  const { gold, silver, copper } = moneyParts(copperValue);
  if (gold > 0) return `${gold.toLocaleString("es")}g ${silver}s ${copper}c`;
  if (silver > 0) return `${silver}s ${copper}c`;
  return `${copper}c`;
}

export function formatFoc(centi: number, minimumFractionDigits = 2): string {
  const safe = Number.isFinite(centi) ? centi : 0;
  return (safe / 100).toLocaleString("es", { minimumFractionDigits, maximumFractionDigits: 2 });
}

export function formatDate(unixSeconds: number): string {
  try {
    return new Intl.DateTimeFormat("es", { day: "2-digit", month: "short", year: "numeric" }).format(new Date(unixSeconds * 1000));
  } catch {
    return "-";
  }
}

export function formatXp(value: number): string {
  if (!Number.isFinite(value)) return "0";
  if (value >= 1000) return `${(value / 1000).toLocaleString("es", { maximumFractionDigits: 1 })}k`;
  return String(value);
}

const RACES: Record<number, string> = {
  1: "Humano", 2: "Orco", 3: "Enano", 4: "Elfo de la noche", 5: "No-muerto", 6: "Tauren", 7: "Gnomo", 8: "Trol", 9: "Goblin", 10: "Elfo de sangre", 11: "Draenei",
};

const CLASSES: Record<number, string> = {
  1: "Guerrero", 2: "Paladín", 3: "Cazador", 4: "Pícaro", 5: "Sacerdote", 6: "Caballero de la Muerte", 7: "Chamán", 8: "Mago", 9: "Brujo", 10: "Monje", 11: "Druida",
};

export function raceName(id: number): string {
  return RACES[id] ?? "Desconocida";
}

export function className(id: number): string {
  return CLASSES[id] ?? "Desconocida";
}

/** Primera grafía visible de un nombre: no parte emojis ni caracteres compuestos. */
export function nameInitial(name: string | null | undefined): string {
  const trimmed = (name ?? "").trim();
  if (!trimmed) return "?";
  const Segmenter = (Intl as unknown as { Segmenter?: new (locale?: string, options?: { granularity: string }) => { segment: (input: string) => Iterable<{ segment: string }> } }).Segmenter;
  let first = "";
  if (Segmenter) {
    first = new Segmenter("es", { granularity: "grapheme" }).segment(trimmed)[Symbol.iterator]().next().value?.segment ?? "";
  }
  if (!first) first = Array.from(trimmed)[0] ?? "";
  return first ? first.toLocaleUpperCase("es") : "?";
}
