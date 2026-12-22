import { ArrowRight, Download, FolderOpen, Sparkles } from "lucide-react";
import type { Account, Section } from "../../types";
import { BrandLogo } from "../BrandLogo";
import { Button } from "../ui/Button";

interface HeroPanelProps {
  account: Account;
  gamePath: string;
  onChooseFolder: () => void;
  onNavigate: (section: Section) => void;
}

/** Gran tarjeta de bienvenida con el sello del reino y las acciones principales. */
export function HeroPanel({ account, gamePath, onChooseFolder, onNavigate }: HeroPanelProps) {
  return (
    <section className="hero-panel panel">
      <span className="hero-glow hero-glow-a" aria-hidden="true" />
      <span className="hero-glow hero-glow-b" aria-hidden="true" />
      <span className="hero-runes" aria-hidden="true" />
      <div className="hero-copy">
        <p className="eyebrow"><Sparkles size={14} aria-hidden="true" /> Cuenta forjada · El yunque te espera</p>
        <h1>Bienvenido, <span>{account.username.toLowerCase()}.</span></h1>
        <p className="hero-description">
          Tu cuenta del reino está lista. Elige la carpeta de tu cliente para descargar el juego completo, reparar archivos o aplicar parches sin salir del launcher.
        </p>
        <div className="hero-actions">
          <Button variant="primary" icon={<FolderOpen size={17} aria-hidden="true" />} onClick={onChooseFolder}>
            {gamePath ? "Cambiar carpeta del juego" : "Elegir carpeta del juego"}
          </Button>
          <Button variant="quiet" icon={<Download size={16} aria-hidden="true" />} trailing={<ArrowRight size={15} aria-hidden="true" />} onClick={() => onNavigate("patches")}>
            Juego y parches
          </Button>
        </div>
      </div>
      <div className="hero-seal" aria-hidden="true">
        <span className="hero-ring hero-ring-outer" />
        <span className="hero-ring hero-ring-inner" />
        <BrandLogo className="hero-crest" />
        <span className="hero-seal-caption">WotLK · 3.3.5a</span>
      </div>
    </section>
  );
}
