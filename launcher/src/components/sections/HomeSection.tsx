import type { Account, GameStatus, Health, RealmStatus, Section } from "../../types";
import { GAME_LABEL } from "../../constants";
import { HeroPanel } from "../home/HeroPanel";
import { StatsGrid } from "../home/StatsGrid";
import { NextSteps } from "../home/NextSteps";
import { AccountSummaryCard } from "../home/AccountSummaryCard";

interface HomeSectionProps {
  account: Account;
  health: Health | null;
  healthError: string | null;
  realm: RealmStatus | null;
  gamePath: string;
  gameStatus: GameStatus | null;
  launching: boolean;
  onPlay: () => void;
  onChooseFolder: () => void;
  onNavigate: (section: Section) => void;
}

/** Panel de inicio: bienvenida, estado del reino y primeros pasos. */
export function HomeSection({ account, health, healthError, realm, gamePath, gameStatus, launching, onPlay, onChooseFolder, onNavigate }: HomeSectionProps) {
  return (
    <div className="section-stack home-stack">
      <div className="home-layout">
        <HeroPanel account={account} gamePath={gamePath} gameStatus={gameStatus} launching={launching} onPlay={onPlay} onChooseFolder={onChooseFolder} onNavigate={onNavigate} />
        <aside className="home-side" aria-label="Estado del reino y cuenta">
          <div className="home-side-head">
            <h2>Forge of Azeroth, de un vistazo</h2>
            <span className="small-muted">{health?.realm ? `${health.realm} · ${GAME_LABEL}` : GAME_LABEL}</span>
          </div>
          <StatsGrid health={health} healthError={healthError} realm={realm} gamePath={gamePath} gameStatus={gameStatus} />
          <AccountSummaryCard account={account} onNavigate={onNavigate} />
        </aside>
      </div>
      <NextSteps account={account} gamePath={gamePath} gameStatus={gameStatus} onNavigate={onNavigate} />
    </div>
  );
}
