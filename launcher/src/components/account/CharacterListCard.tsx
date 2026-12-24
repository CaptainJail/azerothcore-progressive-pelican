import { AlertTriangle, RefreshCw, Users } from "lucide-react";
import type { CharacterSummary } from "../../types";
import { Panel } from "../ui/Panel";

interface CharacterListCardProps {
  characters: CharacterSummary[] | null;
  loading: boolean;
  error: string | null;
  onReload: () => void;
}

/** Lista de personajes de la cuenta; se carga desde la API del launcher. */
export function CharacterListCard({ characters, loading, error, onReload }: CharacterListCardProps) {
  return (
    <Panel className="characters-panel">
      <div className="panel-heading">
        <h3>Personajes en el reino</h3>
        <button type="button" className="icon-button panel-icon-button" onClick={onReload} title="Recargar personajes" aria-label="Recargar personajes" disabled={loading}>
          <RefreshCw size={17} className={loading ? "spin" : ""} aria-hidden="true" />
        </button>
      </div>
      {loading && (
        <div className="skeleton-panel" role="status" aria-label="Consultando personajes en el servidor">
          {[0, 1, 2].map((row) => (
            <div className="skeleton-row" key={row}>
              <span className="skeleton skeleton-avatar" />
              <span className="skeleton-lines">
                <span className="skeleton skeleton-line skeleton-line-mid" />
                <span className="skeleton skeleton-line skeleton-line-short" />
              </span>
              <span className="skeleton skeleton-pill" />
            </div>
          ))}
        </div>
      )}
      {!loading && error && (
        <div className="form-error" role="alert">
          <AlertTriangle size={17} aria-hidden="true" />
          <span>{error} <button type="button" className="inline-retry" onClick={onReload}>Reintentar</button></span>
        </div>
      )}
      {!loading && !error && characters && characters.length === 0 && (
        <div className="empty-inline">
          <Users size={24} aria-hidden="true" />
          <p><strong>Todavía no hay personajes.</strong> Entra al juego con esta cuenta y crea tu primer héroe.</p>
        </div>
      )}
      {!loading && !error && characters && characters.length > 0 && (
        <ul className="character-list">
          {characters.map((character) => (
            <li key={character.guid}>
              <div className="character-rune">{character.name.slice(0, 1)}</div>
              <div className="character-copy">
                <strong>{character.name}</strong>
                <span>Nivel {character.level} · Personaje #{character.guid}</span>
              </div>
              <span className={`character-presence ${character.online ? "online" : ""}`}>{character.online ? "En línea" : "Desconectado"}</span>
            </li>
          ))}
        </ul>
      )}
      {!characters && !loading && !error && <p className="small-muted">No hay datos de personajes disponibles.</p>}
    </Panel>
  );
}
