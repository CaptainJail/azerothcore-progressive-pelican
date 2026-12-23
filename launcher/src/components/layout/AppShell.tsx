import { useState } from "react";
import type { AuthSession, Health, RealmStatus, Section } from "../../types";
import { Sidebar } from "./Sidebar";
import { Topbar } from "./Topbar";
import { AppBackdrop } from "./AppBackdrop";
import { HomeSection } from "../sections/HomeSection";
import { GameSection } from "../sections/GameSection";
import { ShopSection } from "../sections/ShopSection";
import { AccountSection } from "../sections/AccountSection";
import { SettingsSection } from "../sections/SettingsSection";
import { useGameStatus } from "../../hooks/useGameStatus";

interface AppShellProps {
  session: AuthSession;
  apiUrl: string;
  health: Health | null;
  healthError: string | null;
  realm: RealmStatus | null;
  gamePath: string;
  launching: boolean;
  onPlay: () => void;
  onChooseFolder: () => void;
  onLogout: () => void;
  onRefreshStatus: () => void;
  onSaveApi: (value: string) => void;
}

/** Contenedor principal autenticado: barra lateral, cabecera y sección activa. */
export function AppShell({ session, apiUrl, health, healthError, realm, gamePath, launching, onPlay, onChooseFolder, onLogout, onRefreshStatus, onSaveApi }: AppShellProps) {
  const [section, setSection] = useState<Section>("home");
  const { gameStatus, refreshGameStatus } = useGameStatus(gamePath);

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">Saltar al contenido</a>
      <AppBackdrop />
      <Sidebar session={session} health={health} realm={realm} section={section} gameStatus={gameStatus} launching={launching} onPlay={onPlay} onNavigate={setSection} onLogout={onLogout} />
      <main className="main-area" id="main-content" tabIndex={-1}>
        <Topbar section={section} health={health} healthError={healthError} onOpenSettings={() => setSection("settings")} />
        <div className="main-content" key={section}>
          {section === "home" && (
            <HomeSection account={session.account} health={health} healthError={healthError} realm={realm} gamePath={gamePath} gameStatus={gameStatus} launching={launching} onPlay={onPlay} onChooseFolder={onChooseFolder} onNavigate={setSection} />
          )}
          {section === "patches" && <GameSection gamePath={gamePath} apiUrl={apiUrl} onChooseFolder={onChooseFolder} onNavigate={setSection} onGameChanged={() => void refreshGameStatus()} />}
          {section === "shop" && <ShopSection />}
          {section === "account" && <AccountSection session={session} apiUrl={apiUrl} onLogout={onLogout} />}
          {section === "settings" && (
            <SettingsSection apiUrl={apiUrl} health={health} healthError={healthError} onSaveApi={onSaveApi} onRefreshStatus={onRefreshStatus} gamePath={gamePath} onChooseFolder={onChooseFolder} onLogout={onLogout} />
          )}
        </div>
      </main>
    </div>
  );
}
