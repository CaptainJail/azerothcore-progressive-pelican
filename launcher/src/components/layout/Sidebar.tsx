import type { AuthSession, GameStatus, RealmStatus, Section } from "../../types";
import { SERVER_NAME } from "../../constants";
import { BrandLogo } from "../BrandLogo";
import { PlayButton } from "../game/PlayButton";
import { StatusBadge } from "../ui/StatusBadge";
import { MedievalIcon } from "../ui/MedievalIcon";

interface SidebarProps {
  session: AuthSession;
  realm: RealmStatus | null;
  section: Section;
  gameStatus: GameStatus | null;
  isAdmin: boolean;
  shopEnabled: boolean;
  characterMarketEnabled: boolean;
  launching: boolean;
  onPlay: () => void;
  onNavigate: (section: Section) => void;
  onLogout: () => void;
}

const NAV_ITEMS: Array<{ target: Section; label: string; icon: string }> = [
  { target: "home", label: "Inicio", icon: "castle" },
  { target: "patches", label: "Juego y parches", icon: "anvil" },
  { target: "shop", label: "Tienda", icon: "coins" },
  { target: "inventory", label: "Inventario", icon: "backpack" },
  { target: "characterMarket", label: "Personajes", icon: "coins" },
  { target: "account", label: "Cuenta", icon: "crested-helmet" },
];

/** Barra lateral: marca, navegación, estado y cuenta conectada. */
export function Sidebar({ session, realm, section, gameStatus, isAdmin, shopEnabled, characterMarketEnabled, launching, onPlay, onNavigate, onLogout }: SidebarProps) {
  const worldState = realm?.world === true ? "online" : realm?.world === false ? "offline" : "unknown";
  const visibleNavItems = NAV_ITEMS.filter((item) =>
    (item.target !== "shop" || shopEnabled) &&
    (item.target !== "characterMarket" || characterMarketEnabled));
  return (
    <aside className="sidebar">
      <div className="sidebar-brand">
        <BrandLogo className="sidebar-crest" />
        <p className="sidebar-brand-name">{SERVER_NAME}</p>
      </div>

      <nav className="side-nav" aria-label="Secciones del launcher">
        {(isAdmin ? [...visibleNavItems, { target: "admin" as Section, label: "Admin", icon: "crown" }] : visibleNavItems).map((item) => {
          const active = section === item.target;
          return (
            <button
              key={item.target}
              type="button"
              className={`side-nav-button${active ? " active" : ""}`}
              aria-current={active ? "page" : undefined}
              aria-label={item.label}
              title={item.label}
              onClick={() => onNavigate(item.target)}
            >
              <span className="side-nav-icon"><MedievalIcon name={item.icon} size={21} /></span>
              <span className="side-nav-label">{item.label}</span>
            </button>
          );
        })}
      </nav>

      {gameStatus?.installed && <PlayButton variant="sidebar" loading={launching} onClick={onPlay} />}

      <div className="sidebar-spacer" />

      <div className="sidebar-status">
        <p className="eyebrow">Estado del reino</p>
        <StatusBadge state={worldState} label="Mundo" detail={realm ? (realm.world ? "En línea" : "Sin conexión") : "Comprobando"} />
      </div>

      <div className="sidebar-account">
        <div className="avatar-rune" aria-hidden="true">{session.account.username.slice(0, 1)}</div>
        <div className="sidebar-account-copy">
          <span className="account-name">{session.account.username}</span>
          <span className="account-sub">ID {session.account.id}</span>
        </div>
        <button type="button" className="sidebar-logout sidebar-settings" onClick={() => onNavigate("settings")} title="Abrir ajustes" aria-label="Abrir ajustes">
          <MedievalIcon name="cog" size={16} />
          <span>Ajustes</span>
        </button>
        <button type="button" className="sidebar-logout" onClick={onLogout} title="Salir de la sesión" aria-label="Salir de la sesión">
          <MedievalIcon name="exit-door" size={16} />
          <span>Salir</span>
        </button>
      </div>
    </aside>
  );
}
