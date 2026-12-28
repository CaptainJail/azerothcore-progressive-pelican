import type { CSSProperties } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import type { CharacterSummary } from "../../types";
import { formatXp, xpPercent } from "../../utils/format";
import { classColor, className, factionOfRace, raceName } from "../../utils/wow";
import { useAccountPortraits } from "../../hooks/useAccountPortraits";
import { Panel } from "../ui/Panel";
import { Button } from "../ui/Button";
import { MoneyAmount } from "../ui/MoneyAmount";
import { MedievalIcon } from "../ui/MedievalIcon";
import { AccountPortraitStudio } from "./AccountPortraitStudio";

interface CharacterListCardProps {
  characters: CharacterSummary[] | null;
  loading: boolean;
  error: string | null;
  onReload: () => void;
  apiUrl: string;
  token: string;
  gamePath: string;
  portraitAvailable: boolean;
}

const FACTION_LABEL = { alliance: "Alianza", horde: "Horda" } as const;
const FACTION_ICON = { alliance: "checked-shield", horde: "crown" } as const;

/** Galería de héroes de la cuenta con facción, progreso, oro y presencia. */
export function CharacterListCard({ characters, loading, error, onReload, apiUrl, token, gamePath, portraitAvailable }: CharacterListCardProps) {
  const { portraits, jobs, assets, complete, fail } = useAccountPortraits(apiUrl, token, characters, gamePath, portraitAvailable);
  const list = characters ?? [];
  const online = list.filter((character) => character.online).length;
  let subtitle = "Consultando el servidor…";
  if (!loading) {
    if (error) subtitle = "No se pudieron cargar los personajes.";
    else if (characters) subtitle = list.length === 0 ? "Sin personajes todavía." : `${list.length} ${list.length === 1 ? "héroe" : "héroes"} en la cuenta · ${online} en línea`;
  }
  return (
    <>
    <Panel className="characters-panel account-roster">
      <div className="account-section-head">
        <div className="account-section-title">
          <span className="account-section-icon" aria-hidden="true"><MedievalIcon name="crested-helmet" size={22} /></span>
          <div><h3>Héroes de la casa</h3><p>{subtitle}</p></div>
        </div>
        <Button variant="quiet" icon={<RefreshCw size={15} aria-hidden="true" />} loading={loading} onClick={onReload}>Actualizar</Button>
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
        <div className="account-empty">
          <span className="account-empty-crest" aria-hidden="true"><MedievalIcon name="tied-scroll" size={38} /></span>
          <h3>Todavía no hay personajes</h3>
          <p>Entra al juego con esta cuenta y crea tu primer héroe. Aquí aparecerán su facción, nivel, experiencia y oro.</p>
        </div>
      )}

      {!loading && !error && characters && characters.length > 0 && (
        <div className="account-roster-grid">
          {characters.map((character) => {
            const maxLevel = character.level >= 80 || character.xpForNextLevel <= 0;
            const percent = maxLevel ? 100 : Math.max(0, Math.min(100, xpPercent(character.xpIntoLevel, character.xpForNextLevel)));
            const faction = factionOfRace(character.race);
            const factionClass = faction ? ` faction-${faction}` : "";
            return (
              <article
                key={character.guid}
                className={`account-hero-card${character.online ? " online" : ""}`}
                style={{ "--class-color": classColor(character.class) } as CSSProperties}
              >
                <div className="account-hero-head">
                  <span className={`account-hero-emblem${portraits[character.guid] ? " has-portrait" : ""}`} aria-hidden="true">
                    {portraits[character.guid]
                      ? <img src={portraits[character.guid]} alt="" draggable={false} />
                      : <MedievalIcon name="crested-helmet" size={30} />}
                    <span className="account-hero-level">Nv. {character.level}</span>
                  </span>
                  <div className="account-hero-copy">
                    <h4>{character.name}</h4>
                    <p>{raceName(character.race)} · {className(character.class)}</p>
                    <span className={`account-faction${factionClass}`}>
                      <MedievalIcon name={faction ? FACTION_ICON[faction] : "round-shield"} size={13} />
                      {faction ? FACTION_LABEL[faction] : "Sin facción"}
                    </span>
                  </div>
                  <span className={`character-presence${character.online ? " online" : ""}`}>{character.online ? "En línea" : "Desconectado"}</span>
                </div>

                <div className="account-hero-xp">
                  <div className="account-hero-xp-head">
                    <span>{maxLevel ? "Nivel máximo" : `Progreso al nivel ${character.level + 1}`}</span>
                    <span>{Math.round(percent)}%</span>
                  </div>
                  <div className="account-xp-bar" title={maxLevel ? "Nivel máximo" : `XP ${formatXp(character.xpIntoLevel)} / ${formatXp(character.xpForNextLevel)}`}>
                    <span style={{ width: `${percent}%` }} />
                  </div>
                  <small>{maxLevel ? "Experiencia completa" : `${formatXp(character.xpIntoLevel)} / ${formatXp(character.xpForNextLevel)} XP`}</small>
                </div>

                <div className="account-hero-foot">
                  <MoneyAmount copper={character.money} compact />
                  <span className="account-hero-id">Personaje #{character.guid}</span>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {!characters && !loading && !error && <p className="small-muted">No hay datos de personajes disponibles.</p>}
    </Panel>
    {assets && jobs.length > 0 && <AccountPortraitStudio jobs={jobs} assets={assets} onDone={complete} onFail={fail} />}
    </>
  );
}
