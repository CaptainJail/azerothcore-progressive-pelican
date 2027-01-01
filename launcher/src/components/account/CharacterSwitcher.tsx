import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Users } from "lucide-react";
import type { CharacterSummary } from "../../types";
import { MoneyAmount } from "../ui/MoneyAmount";
import { formatXp, nameInitial, xpPercent } from "../../utils/format";

interface CharacterSwitcherProps {
  characters: CharacterSummary[] | null;
  selectedGuid: number | null;
  loading: boolean;
  error: string | null;
  onSelect: (guid: number) => void;
  avatarUrl?: string | null;
}

/** Selector de personaje activo con su oro; alimenta la tienda y la topbar. */
export function CharacterSwitcher({ characters, selectedGuid, loading, error, onSelect, avatarUrl }: CharacterSwitcherProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const selected = characters?.find((character) => character.guid === selectedGuid) ?? characters?.[0] ?? null;

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!selected) {
    return (
      <div className="character-switcher">
        <div className="character-pill character-pill-empty" title={error || "Crea un personaje en el juego para usar la tienda."}>
          <span className="character-pill-avatar"><Users size={16} aria-hidden="true" /></span>
          <span className="character-pill-copy">
            <strong>{loading ? "Cargando personajes…" : "Sin personajes"}</strong>
            <small>{error ? "No se pudo cargar la lista" : "Crea uno en el juego para comprar"}</small>
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="character-switcher" ref={rootRef}>
      <button
        type="button"
        className="character-pill"
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title="Cambiar de personaje para la tienda"
      >
        <span className="character-pill-avatar" aria-hidden="true">{avatarUrl ? <img src={avatarUrl} alt="" /> : nameInitial(selected.name)}</span>
        <span className="character-pill-copy">
          <strong>{selected.name}</strong>
          <small>Nv. {selected.level} · {selected.online ? "En línea" : "Desconectado"}</small>
          {selected.xpForNextLevel > 0 ? (
            <span className="character-pill-xp" title={`XP para el siguiente nivel: ${selected.xpIntoLevel.toLocaleString("es")} / ${selected.xpForNextLevel.toLocaleString("es")}`}>
              <span className="character-xp-track"><span style={{ width: `${xpPercent(selected.xpIntoLevel, selected.xpForNextLevel)}%` }} /></span>
              <em>{formatXp(selected.xpIntoLevel)} / {formatXp(selected.xpForNextLevel)} XP</em>
            </span>
          ) : (
            <span className="character-pill-xp max"><em>Nivel máximo</em></span>
          )}
        </span>
        <span className="character-pill-split" aria-hidden="true" />
        <span className="character-pill-gold">
          <MoneyAmount copper={selected.money} compact />
        </span>
        <ChevronDown size={15} className={open ? "rotate" : ""} aria-hidden="true" />
      </button>
      {open && (
        <div className="character-menu" role="listbox" aria-label="Seleccionar personaje">
          <p className="eyebrow">Personaje para comprar</p>
          {(characters ?? []).map((character) => {
            const active = character.guid === selected.guid;
            return (
              <button
                key={character.guid}
                type="button"
                role="option"
                aria-selected={active}
                className={`character-option${active ? " active" : ""}`}
                onClick={() => { onSelect(character.guid); setOpen(false); }}
              >
                <span className="character-pill-avatar" aria-hidden="true">{active && avatarUrl ? <img src={avatarUrl} alt="" /> : nameInitial(character.name)}</span>
                <span className="character-option-copy">
                  <strong>{character.name}</strong>
                  <small>Nv. {character.level} · {character.online ? "En línea" : "Desconectado"}</small>
                  {character.xpForNextLevel > 0 && <small className="character-option-xp">XP {formatXp(character.xpIntoLevel)} / {formatXp(character.xpForNextLevel)}</small>}
                </span>
                <MoneyAmount copper={character.money} compact />
                {active && <Check size={15} className="character-option-check" aria-hidden="true" />}
              </button>
            );
          })}
          <p className="character-menu-hint">El oro y los requisitos de la tienda corresponden al personaje seleccionado.</p>
        </div>
      )}
    </div>
  );
}
