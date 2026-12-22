import { Download, Home, LogOut, ShoppingBag, Users } from "lucide-react";
import type { AuthSession, Health, RealmStatus, Section } from "../../types";
import { EXPANSION_NAMES, REALM_LABEL, SERVER_NAME } from "../../constants";
import { BrandLogo } from "../BrandLogo";
import { StatusBadge } from "../ui/StatusBadge";

interface SidebarProps {
  session: AuthSession;
  health: Health | null;
  realm: RealmStatus | null;
  section: Section;
  onNavigate: (section: Section) => void;
  onLogout: () => void;
}

const NAV_ITEMS: Array<{ target: Section; label: string; icon: typeof Home }> = [
  { target: "home", label: "Inicio", icon: Home },
  { target: "patches", label: "Juego y parches", icon: Download },
  { target: "shop", label: "Tienda", icon: ShoppingBag },
  { target: "account", label: "Cuenta", icon: Users },
];

/** Barra lateral: marca, navegación, estado y cuenta conectada. */
export function Sidebar({ session, health, realm, section, onNavigate, onLogout }: SidebarProps) {
  const apiState = health?.ok ? "online" : "offline";
  const worldState = realm?.world === true ? "online" : realm?.world === false ? "offline" : "unknown";
  return (
    <aside className="sidebar">
      <div className="sidebar-brand">
        <BrandLogo className="sidebar-crest" />
        <div>
          <p className="sidebar-name">{SERVER_NAME}</p>
          <p className="sidebar-realm">{REALM_LABEL} <span>· WotLK 3.3.5a</span></p>
        </div>
      </div>

      <nav className="side-nav" aria-label="Secciones del launcher">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = section === item.target;
          return (
            <button
              key={item.target}
              type="button"
              className={`side-nav-button${active ? " active" : ""}`}
              aria-current={active ? "page" : undefined}
              onClick={() => onNavigate(item.target)}
            >
              <span className="side-nav-icon"><Icon size={18} aria-hidden="true" /></span>
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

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
          <span className="account-sub">ID {session.account.id} · {EXPANSION_NAMES[session.account.expansion] ?? "WotLK"}</span>
        </div>
        <button type="button" className="icon-button" onClick={onLogout} title="Cerrar sesión" aria-label="Cerrar sesión">
          <LogOut size={17} aria-hidden="true" />
        </button>
      </div>
    </aside>
  );
}
