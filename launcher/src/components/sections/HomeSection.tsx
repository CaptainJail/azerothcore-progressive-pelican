import type { Account, CharacterSummary, FocWallet, GameStatus, Health, RealmStatus, Section } from "../../types";
import { HeroPanel } from "../home/HeroPanel";
import { HeroSpotlight } from "../home/HeroSpotlight";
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
  characters: CharacterSummary[] | null;
  charactersLoading: boolean;
  selectedCharacter: CharacterSummary | null;
  portraitUrl: string | null;
  focWallet: FocWallet | null;
  shopEnabled: boolean;
  isAdmin: boolean;
}

/** Inicio: portada del reino, héroe activo, cuenta y camino al reino. */
export function HomeSection({
  account,
  health,
  healthError,
  realm,
  gamePath,
  gameStatus,
  launching,
  onPlay,
  onChooseFolder,
  onNavigate,
  characters,
  charactersLoading,
  selectedCharacter,
  portraitUrl,
  focWallet,
  shopEnabled,
  isAdmin,
}: HomeSectionProps) {
  return (
    <div className="section-stack home-page">
      <HeroPanel
        account={account}
        health={health}
        healthError={healthError}
        realm={realm}
        gamePath={gamePath}
        gameStatus={gameStatus}
        launching={launching}
        onPlay={onPlay}
        onChooseFolder={onChooseFolder}
        onNavigate={onNavigate}
      />
      <div className="home-grid">
        <HeroSpotlight
          characters={characters}
          loading={charactersLoading}
          selectedCharacter={selectedCharacter}
          portraitUrl={portraitUrl}
          shopEnabled={shopEnabled}
          onNavigate={onNavigate}
        />
        <AccountSummaryCard account={account} focWallet={focWallet} isAdmin={isAdmin} onNavigate={onNavigate} />
      </div>
      <NextSteps account={account} gamePath={gamePath} gameStatus={gameStatus} onNavigate={onNavigate} onChooseFolder={onChooseFolder} />
    </div>
  );
}
