import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import type { AuthSession, Health, RealmStatus, Section } from "../../types";
import { Sidebar } from "./Sidebar";
import { Topbar } from "./Topbar";
import { AppBackdrop } from "./AppBackdrop";
import { useGameStatus } from "../../hooks/useGameStatus";
import { useCharacters } from "../../hooks/useCharacters";
import { useAdminPermissions } from "../../hooks/useAdminPermissions";
import { ErrorBoundary } from "../ui/ErrorBoundary";
import { UpdateBanner } from "../ui/UpdateBanner";
import { useLauncherUpdater } from "../../hooks/useLauncherUpdater";
import { FriendsDock } from "../friends/FriendsDock";
import { useCharacterPortrait } from "../../hooks/useCharacterPortrait";
import { useFocWallet } from "../../hooks/useFocWallet";
import { getCharacterMarketStatus } from "../../api";

// Secciones y visor 3D se cargan bajo demanda para que el arranque no incluya three ni el resto de pantallas.
const HomeSection = lazy(() => import("../sections/HomeSection").then((module) => ({ default: module.HomeSection })));
const GameSection = lazy(() => import("../sections/GameSection").then((module) => ({ default: module.GameSection })));
const ShopSection = lazy(() => import("../sections/ShopSection").then((module) => ({ default: module.ShopSection })));
const EconomySection = lazy(() => import("../sections/EconomySection").then((module) => ({ default: module.EconomySection })));
const InventorySection = lazy(() => import("../sections/InventorySection").then((module) => ({ default: module.InventorySection })));
const AccountSection = lazy(() => import("../sections/AccountSection").then((module) => ({ default: module.AccountSection })));
const AdminSection = lazy(() => import("../sections/AdminSection").then((module) => ({ default: module.AdminSection })));
const SettingsSection = lazy(() => import("../sections/SettingsSection").then((module) => ({ default: module.SettingsSection })));
const PortraitRenderer = lazy(() => import("../account/PortraitRenderer").then((module) => ({ default: module.PortraitRenderer })));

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
  const [characterMarketEnabled, setCharacterMarketEnabled] = useState(false);
  const { gameStatus, refreshGameStatus } = useGameStatus(gamePath);
  const shopEnabled = Boolean(gamePath && gameStatus?.installed);
  const { characters, loading: charactersLoading, error: charactersError, reload: reloadCharacters } = useCharacters(apiUrl, session.token);
  const selectedStorageKey = `forja.selectedCharacter.${session.account.id}`;
  const [selectedGuid, setSelectedGuid] = useState<number | null>(() => {
    const raw = localStorage.getItem(selectedStorageKey);
    return raw ? Number(raw) : null;
  });
  const { permissions, loading: permissionsLoading, error: permissionsError, refresh: refreshPermissions } = useAdminPermissions(apiUrl, session.token);
  const isAdmin = permissions?.isAdmin === true;
  const updater = useLauncherUpdater();
  const refreshCharacters = useCallback(() => { void reloadCharacters(); }, [reloadCharacters]);
  const handleGameChanged = useCallback(() => { void refreshGameStatus(); }, [refreshGameStatus]);

  useEffect(() => {
    if (!characters) return;
    if (selectedGuid !== null && characters.some((character) => character.guid === selectedGuid)) return;
    const next = characters.find((character) => character.online)?.guid ?? characters[0]?.guid ?? null;
    setSelectedGuid(next);
    if (next !== null) localStorage.setItem(selectedStorageKey, String(next));
  }, [characters, selectedGuid, selectedStorageKey]);

  useEffect(() => {
    if (section === "shop" && !shopEnabled) setSection("home");
  }, [section, shopEnabled]);

  // Comprueba el mercado de personajes con reintentos acotados: un fallo inicial no oculta la pestaña toda la sesión.
  useEffect(() => {
    let active = true;
    let timer: number | undefined;
    let attempts = 0;
    const check = () => {
      getCharacterMarketStatus(apiUrl, session.token)
        .then(() => { if (active) setCharacterMarketEnabled(true); })
        .catch(() => {
          if (!active) return;
          setCharacterMarketEnabled(false);
          attempts += 1;
          if (attempts < 5) timer = window.setTimeout(check, Math.min(15000 * attempts, 60000));
        });
    };
    check();
    return () => { active = false; if (timer !== undefined) window.clearTimeout(timer); };
  }, [apiUrl, session.token]);

  function handleSelectCharacter(guid: number) {
    setSelectedGuid(guid);
    localStorage.setItem(selectedStorageKey, String(guid));
  }

  const selectedCharacter = characters?.find((character) => character.guid === selectedGuid) ?? characters?.[0] ?? null;
  const portraitAvailable = Boolean(gamePath && gameStatus?.installed);
  const portrait = useCharacterPortrait(apiUrl, session.token, selectedCharacter, gamePath, portraitAvailable);
  const { wallet: focWallet } = useFocWallet(apiUrl, session.token);

  return (
    <div className="app-shell" data-section={section}>
      <a className="skip-link" href="#main-content">Saltar al contenido</a>
      <AppBackdrop />
      <Sidebar session={session} realm={realm} section={section} gameStatus={gameStatus} isAdmin={isAdmin} shopEnabled={shopEnabled} launching={launching} onPlay={onPlay} onNavigate={setSection} onLogout={onLogout} />
      <main className="main-area" id="main-content" tabIndex={-1}>
        <Topbar section={section} health={health} healthError={healthError} characters={characters} charactersLoading={charactersLoading} charactersError={charactersError} selectedGuid={selectedGuid} onSelectCharacter={handleSelectCharacter} avatarUrl={portrait.url} focWallet={focWallet} onOpenWallet={() => setSection("economy")} />
        <UpdateBanner checking={updater.checking} available={updater.available} installing={updater.installing} version={updater.version} notes={updater.notes} progress={updater.progress} error={updater.error} onInstall={() => void updater.installUpdate()} onDismiss={updater.dismissUpdate} onRetry={() => void updater.checkForUpdates()} />
        <div className="main-content" key={section}>
          <ErrorBoundary key={section}>
            <Suspense fallback={<div className="inline-state" role="status">Cargando sección…</div>}>
              {section === "home" && (
                <HomeSection account={session.account} health={health} healthError={healthError} realm={realm} gamePath={gamePath} gameStatus={gameStatus} launching={launching} onPlay={onPlay} onChooseFolder={onChooseFolder} onNavigate={setSection} characters={characters} charactersLoading={charactersLoading} selectedCharacter={selectedCharacter} portraitUrl={portrait.url} focWallet={focWallet} shopEnabled={shopEnabled} isAdmin={isAdmin} />
              )}
              {section === "patches" && <GameSection gamePath={gamePath} apiUrl={apiUrl} onChooseFolder={onChooseFolder} onNavigate={setSection} onGameChanged={handleGameChanged} />}
              {section === "shop" && shopEnabled && <ShopSection apiUrl={apiUrl} token={session.token} accountId={session.account.id} gamePath={gamePath} characterMarketEnabled={characterMarketEnabled} selectedCharacter={selectedCharacter} focWallet={focWallet} onRefreshCharacters={refreshCharacters} />}
              {section === "economy" && <EconomySection apiUrl={apiUrl} token={session.token} selectedCharacter={selectedCharacter} onRefreshCharacters={refreshCharacters} />}
              {section === "inventory" && <InventorySection apiUrl={apiUrl} token={session.token} selectedCharacter={selectedCharacter} gamePath={gamePath} />}
              {section === "account" && <AccountSection apiUrl={apiUrl} session={session} characters={characters} loading={charactersLoading} error={charactersError} onReload={() => void reloadCharacters()} onLogout={onLogout} focWallet={focWallet} permissions={permissions} gamePath={gamePath} portraitAvailable={portraitAvailable} />}
              {section === "admin" && isAdmin && <AdminSection apiUrl={apiUrl} token={session.token} permissions={permissions} permissionsLoading={permissionsLoading} permissionsError={permissionsError} onRefreshPermissions={() => void refreshPermissions()} />}
              {section === "settings" && (
                <SettingsSection apiUrl={apiUrl} health={health} healthError={healthError} onSaveApi={onSaveApi} onRefreshStatus={onRefreshStatus} gamePath={gamePath} onChooseFolder={onChooseFolder} onLogout={onLogout} />
              )}
            </Suspense>
          </ErrorBoundary>
        </div>
      </main>
      <FriendsDock apiUrl={apiUrl} token={session.token} character={selectedCharacter} />
      {portrait.renderAppearance && portrait.assets && (
        <ErrorBoundary fallback={null}>
          <Suspense fallback={null}>
            <PortraitRenderer assets={portrait.assets} appearance={portrait.renderAppearance} onDone={portrait.complete} onError={portrait.fail} />
          </Suspense>
        </ErrorBoundary>
      )}
    </div>
  );
}
