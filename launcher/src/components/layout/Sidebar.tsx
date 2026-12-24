import { Backpack, Coins, Download, Home, LogOut, ShieldCheck, ShoppingBag, Users } from "lucide-react";
import type { AuthSession, GameStatus, Health, RealmStatus, Section } from "../../types";
import { SERVER_NAME } from "../../constants";
import { BrandLogo } from "../BrandLogo";
import { PlayButton } from "../game/PlayButton";
import { StatusBadge } from "../ui/StatusBadge";

interface SidebarProps {
  session: AuthSession;
  health: Health | null;
  realm: RealmStatus | null;
  section: Section;
  gameStatus: GameStatus | null;
  isAdmin: boolean;
  shopEnabled: boolean;
  launching: boolean;
  onPlay: () => void;
  onNavigate: (section: Section) => void;
  onLogout: () => void;
}

const NAV_ITEMS: Array<{ target: Section; label: string; icon: typeof Home }> = [
  { target: "home", label: "Inicio", icon: Home },
  { target: "patches", label: "Juego y parches", icon: Download },
  { target: "shop", label: "Tienda", icon: ShoppingBag },
  { target: "economy", label: "FOC", icon: Coins },
  { target: "inventory", label: "Inventario", icon: Backpack },
  { target: "account", label: "Cuenta", icon: Users },
];

/** Barra lateral: marca, navegación, estado y cuenta conectada. */
export function Sidebar({ session, health, realm, section, gameStatus, isAdmin, shopEnabled, launching, onPlay, onNavigate, onLogout }: SidebarProps) {
  const apiState = health?.ok ? "online" : "offline";
  const worldState = realm?.world === true ? "online" : realm?.world === false ? "offline" : "unknown";
  const visibleNavItems = NAV_ITEMS.filter((item) => item.target !== "shop" || shopEnabled);
  return (
    <aside className="sidebar">
      <div className="sidebar-brand">
        <BrandLogo className="sidebar-crest" />
        <p className="sidebar-brand-name">{SERVER_NAME}</p>
      </div>

      <nav className="side-nav" aria-label="Secciones del launcher">
        {(isAdmin ? [...visibleNavItems, { target: "admin" as Section, label: "Admin", icon: ShieldCheck }] : visibleNavItems).map((item) => {
          const Icon = item.icon;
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
              <span className="side-nav-icon"><Icon size={20} aria-hidden="true" /></span>
              <span className="side-nav-label">{item.label}</span>
            </button>
          );
        })}
      </nav>

      {gameStatus?.installed && <PlayButton variant="sidebar" loading={launching} onClick={onPlay} />}

      <div className="sidebar-spacer" />

      <div className="sidebar-status">
        <p className="eyebrow">Estado del reino</p>
        <StatusBadge state={apiState} label="API" detail={health?.version ? `v${health.version}` : "Sin conexión"} />
        <StatusBadge state={worldState} label="Mundo" detail={realm ? (realm.world ? "En línea" : "Offline") : "Solo app"} />
      </div>

      <div className="sidebar-account">
        <div className="avatar-rune" aria-hidden="true">{session.account.username.slice(0, 1)}</div>
        <div className="sidebar-account-copy">
          <span className="account-name">{session.account.username}</span>
          <span className="account-sub">ID {session.account.id}</span>
        </div>
        <button type="button" className="sidebar-logout" onClick={onLogout} title="Cerrar sesión" aria-label="Cerrar sesión">
          <LogOut size={15} aria-hidden="true" />
          <span>Salir</span>
        </button>
      </div>
    </aside>
  );
}
