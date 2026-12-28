import { HardDrive, Server, ShieldCheck, Swords } from "lucide-react";
import type { GameStatus, Health, RealmStatus } from "../../types";
import { folderNameFromPath } from "../../utils/format";

interface StatsGridProps {
  health: Health | null;
  healthError: string | null;
  realm: RealmStatus | null;
  gamePath: string;
  gameStatus: GameStatus | null;
}

/** Cuatro tarjetas de estado: servicio, autenticación, mundo y cliente local. */
export function StatsGrid({ health, healthError, realm, gamePath, gameStatus }: StatsGridProps) {
  const apiKind = health?.ok ? "online" : healthError ? "offline" : "pending";
  const authKind = realm?.auth === true ? "online" : realm?.auth === false ? "offline" : "unknown";
  const worldKind = realm?.world === true ? "online" : realm?.world === false ? "offline" : "unknown";
  const installed = gameStatus?.installed === true;
  const clientKind = installed ? "online" : gamePath ? "pending" : "unknown";
  const folderName = folderNameFromPath(gamePath);
  const realmMissing = healthError ? "Sin datos del reino" : "Comprobando conexión";

  return (
    <div className="stat-grid">
      <article className="stat-tile panel">
        <div className="stat-icon"><Server size={20} aria-hidden="true" /></div>
        <div className="stat-copy">
          <p className="stat-label">Servicio del launcher</p>
          <p className="stat-value">{health?.ok ? "Conectada" : healthError ? "Sin conexión" : "Comprobando"}</p>
          <p className="stat-note">{health?.ok ? "Conexión operativa" : healthError ?? "Conectando con el servidor"}</p>
        </div>
        <span className={`signal signal-${apiKind}`} aria-label={`Servicio ${health?.ok ? "conectado" : healthError ? "sin conexión" : "comprobando"}`} />
      </article>
      <article className="stat-tile panel">
        <div className="stat-icon"><ShieldCheck size={20} aria-hidden="true" /></div>
        <div className="stat-copy">
          <p className="stat-label">Autenticación</p>
          <p className="stat-value">{authKind === "online" ? "En línea" : authKind === "offline" ? "Sin conexión" : "Sin datos"}</p>
          <p className="stat-note">{realm ? (realm.auth ? "Acceso disponible" : "Servicio no disponible") : realmMissing}</p>
        </div>
        <span className={`signal signal-${authKind}`} aria-label={`Autenticación ${authKind}`} />
      </article>
      <article className="stat-tile panel">
        <div className="stat-icon"><Swords size={20} aria-hidden="true" /></div>
        <div className="stat-copy">
          <p className="stat-label">Mundo</p>
          <p className="stat-value">{worldKind === "online" ? "En línea" : worldKind === "offline" ? "Sin conexión" : "Sin datos"}</p>
          <p className="stat-note">{realm ? (realm.world ? "Mundo disponible" : "Mundo no disponible") : realmMissing}</p>
        </div>
        <span className={`signal signal-${worldKind}`} aria-label={`Mundo ${worldKind}`} />
      </article>
      <article className="stat-tile panel">
        <div className="stat-icon"><HardDrive size={20} aria-hidden="true" /></div>
        <div className="stat-copy">
          <p className="stat-label">Cliente</p>
          <p className="stat-value">{installed ? "Instalado" : gamePath ? "Sin instalar" : "Sin configurar"}</p>
          <p className="stat-note">{folderName ? `${folderName}${installed ? "" : " · juego no detectado"}` : "Elige la carpeta de tu World of Warcraft"}</p>
        </div>
        <span className={`signal signal-${clientKind}`} aria-label={`Cliente ${installed ? "instalado" : gamePath ? "sin instalar" : "sin configurar"}`} />
      </article>
    </div>
  );
}
