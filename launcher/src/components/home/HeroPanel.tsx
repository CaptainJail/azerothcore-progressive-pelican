import { Download, FolderOpen, HardDrive, Server, ShieldCheck, Swords } from "lucide-react";
import type { Account, GameStatus, Health, RealmStatus, Section } from "../../types";
import { GAME_LABEL } from "../../constants";
import { folderNameFromPath } from "../../utils/format";
import { Button } from "../ui/Button";
import { PlayButton } from "../game/PlayButton";
import { MedievalIcon } from "../ui/MedievalIcon";

interface HeroPanelProps {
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

type SignalKind = "online" | "offline" | "pending" | "unknown";
type OverallKind = "ready" | "attention" | "danger" | "pending";

/** Portada de Inicio: bienvenida, acciones principales y señales del reino y del cliente. */
export function HeroPanel({ account, health, healthError, realm, gamePath, gameStatus, launching, onPlay, onChooseFolder, onNavigate }: HeroPanelProps) {
  const installed = gameStatus?.installed === true;
  const folderName = folderNameFromPath(gamePath);

  const apiKind: SignalKind = health?.ok ? "online" : healthError ? "offline" : "pending";
  const authKind: SignalKind = realm?.auth === true ? "online" : realm?.auth === false ? "offline" : "unknown";
  const worldKind: SignalKind = realm?.world === true ? "online" : realm?.world === false ? "offline" : "unknown";
  const clientKind: SignalKind = installed ? "online" : gamePath ? "pending" : "unknown";

  const anyOffline = apiKind === "offline" || authKind === "offline" || worldKind === "offline";
  const checking = apiKind === "pending" || authKind === "unknown" || worldKind === "unknown";
  const allReady = apiKind === "online" && authKind === "online" && worldKind === "online" && installed;
  const overall: OverallKind = anyOffline ? "danger" : allReady ? "ready" : checking ? "pending" : "attention";
  const overallLabel = overall === "ready" ? "Todo listo" : overall === "danger" ? "Con incidencias" : overall === "pending" ? "Comprobando" : "Cliente pendiente";

  const realmMissing = healthError ? "Sin datos del reino" : "Comprobando conexión";
  const signals: Array<{ key: string; icon: React.ReactNode; label: string; value: string; note: string; kind: SignalKind }> = [
    {
      key: "api",
      icon: <Server size={18} aria-hidden="true" />,
      label: "Servicio del launcher",
      value: health?.ok ? "Conectada" : healthError ? "Sin conexión" : "Comprobando",
      note: health?.ok ? "Conexión operativa" : healthError ?? "Conectando con el servidor",
      kind: apiKind,
    },
    {
      key: "auth",
      icon: <ShieldCheck size={18} aria-hidden="true" />,
      label: "Autenticación",
      value: authKind === "online" ? "En línea" : authKind === "offline" ? "Sin conexión" : "Sin datos",
      note: realm ? (realm.auth ? "Acceso disponible" : "Servicio no disponible") : realmMissing,
      kind: authKind,
    },
    {
      key: "world",
      icon: <Swords size={18} aria-hidden="true" />,
      label: "Mundo",
      value: worldKind === "online" ? "En línea" : worldKind === "offline" ? "Sin conexión" : "Sin datos",
      note: realm ? (realm.world ? "Mundo disponible" : "Mundo no disponible") : realmMissing,
      kind: worldKind,
    },
    {
      key: "client",
      icon: <HardDrive size={18} aria-hidden="true" />,
      label: "Cliente local",
      value: installed ? "Instalado" : gamePath ? "Sin instalar" : "Sin configurar",
      note: installed ? `${folderName || "Carpeta lista"} · versión ${gameStatus?.version || "detectada"}` : folderName ? `${folderName} · juego no detectado` : "Elige la carpeta de tu World of Warcraft",
      kind: clientKind,
    },
  ];

  const description = installed
    ? `Tu cuenta está lista y el cliente ${gameStatus?.version ? `versión ${gameStatus.version} ` : ""}está instalado${folderName ? ` en ${folderName}` : ""}. Pulsa Jugar para entrar o cambia la carpeta si lo necesitas.`
    : gamePath
      ? "Tu cuenta está lista. La carpeta seleccionada aún no tiene el cliente instalado: descarga el juego o aplica los parches desde Juego y parches."
      : "Tu cuenta del reino está lista. Elige la carpeta de tu cliente para descargar el juego completo, reparar archivos o aplicar parches sin salir del launcher.";

  return (
    <section className="home-hero" aria-label="Inicio">
      <div className="home-hero-copy">
        <p className="home-hero-kicker">
          <MedievalIcon name="crown" size={15} />
          {health?.realm || "Reino"} <span aria-hidden="true">·</span> {GAME_LABEL}
        </p>
        <h1 className="home-hero-title">Bienvenido, <span>{account.username.toLowerCase()}.</span></h1>
        <p className="home-hero-lead">{description}</p>
        <div className="home-hero-actions">
          {installed && <PlayButton variant="hero" loading={launching} onClick={onPlay} />}
          <Button variant={installed ? "quiet" : "primary"} icon={<FolderOpen size={18} aria-hidden="true" />} onClick={onChooseFolder}>
            {gamePath ? (installed ? "Cambiar carpeta" : "Cambiar carpeta del juego") : "Elegir carpeta del juego"}
          </Button>
          <Button variant="quiet" icon={<Download size={16} aria-hidden="true" />} onClick={() => onNavigate("patches")}>
            Juego y parches
          </Button>
        </div>
      </div>

      <aside className="home-signals" aria-label="Estado del reino y del cliente">
        <div className="home-signals-head">
          <div>
            <h2>Señales del reino</h2>
            <p>{health?.ok ? `${health.realm || "Reino"} · ${health.service || "servicio"} ${health.version || ""}`.trim() : "Comprobando servicios"}</p>
          </div>
          <span className={`home-overall home-overall-${overall}`}>{overallLabel}</span>
        </div>
        <ul className="home-signal-list">
          {signals.map((signal) => (
            <li key={signal.key} className={`home-signal is-${signal.kind}`}>
              <span className="home-signal-icon" aria-hidden="true">{signal.icon}</span>
              <span className="home-signal-copy">
                <strong>{signal.label}</strong>
                <small>{signal.note}</small>
              </span>
              <span className="home-signal-state">
                <i className="home-dot" aria-hidden="true" />
                {signal.value}
              </span>
            </li>
          ))}
        </ul>
      </aside>
    </section>
  );
}
