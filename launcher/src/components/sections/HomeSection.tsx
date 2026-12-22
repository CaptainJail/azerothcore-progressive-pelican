import type { Account, Health, RealmStatus, Section } from "../../types";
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
  onChooseFolder: () => void;
  onNavigate: (section: Section) => void;
}

/** Panel de inicio: bienvenida, estado del reino y primeros pasos. */
export function HomeSection({ account, health, healthError, realm, gamePath, onChooseFolder, onNavigate }: HomeSectionProps) {
  return (
    <div className="section-stack">
      <HeroPanel account={account} gamePath={gamePath} onChooseFolder={onChooseFolder} onNavigate={onNavigate} />
      <div className="section-heading-row">
        <div>
          <p className="eyebrow">Estado en tiempo real</p>
          <h2>La forja, de un vistazo</h2>
        </div>
        <span className="small-muted">{health?.realm ? `${health.realm} · ${GAME_LABEL}` : GAME_LABEL}</span>
      </div>
      <StatsGrid health={health} healthError={healthError} realm={realm} gamePath={gamePath} />
      <div className="two-column-grid">
        <NextSteps account={account} gamePath={gamePath} onNavigate={onNavigate} />
        <AccountSummaryCard account={account} onNavigate={onNavigate} />
      </div>
    </div>
  );
}
