import { Download, FolderOpen } from "lucide-react";
import { BRANDING } from "../../branding";
import type { Account, GameStatus, Section } from "../../types";
import { Button } from "../ui/Button";
import { PlayButton } from "../game/PlayButton";

interface HeroPanelProps {
  account: Account;
  gamePath: string;
  gameStatus: GameStatus | null;
  launching: boolean;
  onPlay: () => void;
  onChooseFolder: () => void;
  onNavigate: (section: Section) => void;
}

/** Gran tarjeta de bienvenida sobre el fondo del reino con las acciones principales. */
export function HeroPanel({ account, gamePath, gameStatus, launching, onPlay, onChooseFolder, onNavigate }: HeroPanelProps) {
  const hasBackgroundImage = BRANDING.backgrounds.hero.image.trim().length > 0;

  return (
    <section className={`hero-panel panel${hasBackgroundImage ? " has-hero-image" : ""}`}>
      <div className="hero-copy">
        <h1>Bienvenido, <span>{account.username.toLowerCase()}.</span></h1>
        <p className="hero-description">
          {gameStatus?.installed
            ? "Tu cuenta del reino está lista y tu cliente está instalado. Pulsa Jugar para entrar o cambia la carpeta si lo necesitas."
            : "Tu cuenta del reino está lista. Elige la carpeta de tu cliente para descargar el juego completo, reparar archivos o aplicar parches sin salir del launcher."}
        </p>
        <div className="hero-actions">
          {gameStatus?.installed && <PlayButton variant="hero" loading={launching} onClick={onPlay} />}
          <Button variant={gameStatus?.installed ? "quiet" : "primary"} icon={<FolderOpen size={18} aria-hidden="true" />} onClick={onChooseFolder}>
            {gamePath ? (gameStatus?.installed ? "Cambiar carpeta" : "Cambiar carpeta del juego") : "Elegir carpeta del juego"}
          </Button>
          <Button variant="quiet" icon={<Download size={16} aria-hidden="true" />} onClick={() => onNavigate("patches")}>
            Juego y parches
          </Button>
        </div>
      </div>
    </section>
  );
}
