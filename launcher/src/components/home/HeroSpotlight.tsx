import type { CSSProperties } from "react";
import { LoaderCircle } from "lucide-react";
import type { CharacterSummary, Section } from "../../types";
import { formatXp, xpPercent } from "../../utils/format";
import { classColor, className, factionOfRace, raceName } from "../../utils/wow";
import { Panel } from "../ui/Panel";
import { Button } from "../ui/Button";
import { MoneyAmount } from "../ui/MoneyAmount";
import { MedievalIcon } from "../ui/MedievalIcon";

interface HeroSpotlightProps {
  characters: CharacterSummary[] | null;
  loading: boolean;
  selectedCharacter: CharacterSummary | null;
  portraitUrl: string | null;
  shopEnabled: boolean;
  onNavigate: (section: Section) => void;
}

const FACTION_LABEL = { alliance: "Alianza", horde: "Horda" } as const;
const FACTION_ICON = { alliance: "checked-shield", horde: "crown" } as const;

/** Escaparate del héroe elegido en la barra superior: retrato, clase, nivel, XP y oro. */
export function HeroSpotlight({ characters, loading, selectedCharacter, portraitUrl, shopEnabled, onNavigate }: HeroSpotlightProps) {
  if (!selectedCharacter) {
    if (loading) {
      return (
        <Panel className="home-champion home-champion-empty">
          <span className="home-champion-empty-crest" aria-hidden="true"><LoaderCircle size={30} className="spin" /></span>
          <div>
            <h3>Buscando héroes en tu cuenta</h3>
            <p>Consultando los personajes asociados a tu cuenta en el servidor del reino.</p>
          </div>
        </Panel>
      );
    }
    const hasRoster = (characters?.length ?? 0) > 0;
    return (
      <Panel className="home-champion home-champion-empty">
        <span className="home-champion-empty-crest" aria-hidden="true"><MedievalIcon name="crested-helmet" size={40} /></span>
        <div>
          <h3>{hasRoster ? "Elige tu héroe activo" : "Aún no tienes héroes"}</h3>
          <p>
            {hasRoster
              ? "Selecciona un personaje en la barra superior para ver aquí su retrato, nivel y oro."
              : "Entra al juego con tu cuenta y crea tu primer personaje. Cuando exista, aquí verás su retrato, nivel, experiencia y oro."}
          </p>
          <Button variant="quiet" className="home-champion-empty-action" onClick={() => onNavigate("account")}>Ir a tu cuenta</Button>
        </div>
      </Panel>
    );
  }

  const character = selectedCharacter;
  const maxLevel = character.level >= 80 || character.xpForNextLevel <= 0;
  const percent = maxLevel ? 100 : Math.max(0, Math.min(100, xpPercent(character.xpIntoLevel, character.xpForNextLevel)));
  const faction = factionOfRace(character.race);

  return (
    <Panel className="home-champion" as="section" aria-label="Tu héroe activo" style={{ "--class-color": classColor(character.class) } as CSSProperties}>
      <div className="home-champion-stage">
        <div className="home-champion-portrait">
          <span className="home-champion-glow" aria-hidden="true" />
          {portraitUrl
            ? <img src={portraitUrl} alt="" draggable={false} />
            : <MedievalIcon name="crested-helmet" size={74} />}
          <span className="home-champion-level">Nv. {character.level}</span>
        </div>
        <div className="home-champion-copy">
          <p className="home-champion-tag">Tu héroe activo</p>
          <h3>{character.name}</h3>
          <p className="home-champion-meta">
            {raceName(character.race)} · {className(character.class)}
            <span className={`home-faction${faction ? ` faction-${faction}` : ""}`}>
              <MedievalIcon name={faction ? FACTION_ICON[faction] : "round-shield"} size={13} />
              {faction ? FACTION_LABEL[faction] : "Sin facción"}
            </span>
          </p>
          <div className="home-champion-stats">
            <span className={`home-presence${character.online ? " online" : ""}`}><i aria-hidden="true" />{character.online ? "En línea" : "Desconectado"}</span>
            <MoneyAmount copper={character.money} compact />
          </div>
          <div className="home-champion-xp">
            <div className="home-champion-xp-head">
              <span>{maxLevel ? "Nivel máximo" : `Progreso al nivel ${character.level + 1}`}</span>
              <span>{Math.round(percent)}%</span>
            </div>
            <div className="home-xp-bar" title={maxLevel ? "Nivel máximo" : `XP ${formatXp(character.xpIntoLevel)} / ${formatXp(character.xpForNextLevel)}`}>
              <span style={{ width: `${percent}%` }} />
            </div>
            <small>{maxLevel ? "Experiencia completa" : `${formatXp(character.xpIntoLevel)} / ${formatXp(character.xpForNextLevel)} XP`}</small>
          </div>
        </div>
      </div>
      <div className="home-champion-actions">
        <Button variant="quiet" icon={<MedievalIcon name="backpack" size={17} />} onClick={() => onNavigate("inventory")}>Inventario</Button>
        {shopEnabled && <Button variant="quiet" icon={<MedievalIcon name="coins" size={17} />} onClick={() => onNavigate("shop")}>Tienda</Button>}
        <Button variant="quiet" icon={<MedievalIcon name="crested-helmet" size={17} />} onClick={() => onNavigate("account")}>Personajes</Button>
      </div>
    </Panel>
  );
}
