import { Sparkles, Settings, LoaderCircle, AlertTriangle } from "lucide-react";
import type { CharacterSummary, FocWallet, Health, Section } from "../../types";
import type { PortraitStatus } from "../../hooks/useCharacterPortrait";
import { SECTION_META, SERVER_NAME } from "../../constants";
import { Button } from "../ui/Button";
import { StatusBadge } from "../ui/StatusBadge";
import { CharacterSwitcher } from "../account/CharacterSwitcher";
import { FocCoin } from "../economy/FocCoin";

interface TopbarProps {
  section: Section;
  health: Health | null;
  healthError: string | null;
  onOpenSettings: () => void;
  characters: CharacterSummary[] | null;
  charactersLoading: boolean;
  charactersError: string | null;
  selectedGuid: number | null;
  onSelectCharacter: (guid: number) => void;
  avatarUrl: string | null;
  portraitStatus: PortraitStatus;
  portraitMessage: string | null;
  portraitAvailable: boolean;
  onGeneratePortrait: () => void;
  focWallet: FocWallet | null;
  onOpenWallet: () => void;
}

/** Cabecera del área principal: ubicación actual, estado y acceso a ajustes. */
export function Topbar({ section, health, healthError, onOpenSettings, characters, charactersLoading, charactersError, selectedGuid, onSelectCharacter, avatarUrl, portraitStatus, portraitMessage, portraitAvailable, onGeneratePortrait, focWallet, onOpenWallet }: TopbarProps) {
  const meta = SECTION_META[section];
  const portraitBusy = portraitStatus === "loading" || portraitStatus === "preparing" || portraitStatus === "generating";
  const portraitLabel = portraitBusy
    ? portraitStatus === "preparing" ? "Preparando modelos…" : portraitStatus === "generating" ? "Renderizando retrato…" : "Preparando retrato…"
    : avatarUrl ? "Retrato 3D" : "Crear retrato 3D";
  return (
    <header className="topbar">
      <div className="topbar-crumb">
        <span className="topbar-realm">{SERVER_NAME}</span>
        <span className="topbar-sep" aria-hidden="true">/</span>
        <span className="topbar-section">{meta.label}</span>
      </div>
      <div className="topbar-actions">
        <CharacterSwitcher characters={characters} selectedGuid={selectedGuid} loading={charactersLoading} error={charactersError} onSelect={onSelectCharacter} avatarUrl={avatarUrl} />
        {focWallet && (
          <button type="button" className="topbar-foc" onClick={onOpenWallet} title={`Cartera FOC: ${focWallet.balance.toLocaleString("es")} ${focWallet.name}${focWallet.reserved > 0 ? ` · ${focWallet.reserved.toLocaleString("es")} reservados` : ""}`} aria-label={`Cartera FOC, saldo ${focWallet.balance.toLocaleString("es")} ${focWallet.name}. Abrir cartera`}>
            <FocCoin iconUrl={focWallet.iconUrl} size={22} />
            <span className="topbar-foc-balance">{focWallet.balance.toLocaleString("es")}</span>
            <em>{focWallet.name}</em>
          </button>
        )}
        {/* El estado del reino vive en la barra lateral; aquí solo asoma si hay un problema. */}
        {!health?.ok && (
          <div className="topbar-status">
            <StatusBadge state={healthError ? "offline" : "pending"} label={healthError ? "Servidor sin conexión" : "Conectando"} />
          </div>
        )}
        <button
          type="button"
          className={`portrait-button${avatarUrl ? " has-avatar" : ""}${portraitStatus === "error" ? " error" : ""}`}
          onClick={onGeneratePortrait}
          disabled={portraitBusy || !selectedGuid || !portraitAvailable}
          title={!portraitAvailable ? "Instala o elige un cliente de juego para generar el retrato 3D" : portraitMessage || (avatarUrl ? "Regenerar retrato 3D del personaje" : "Crear un retrato 3D cacheado del personaje seleccionado")}
          aria-label={portraitLabel}
        >
          {portraitBusy ? <LoaderCircle size={18} className="spin" aria-hidden="true" /> : portraitStatus === "error" ? <AlertTriangle size={18} aria-hidden="true" /> : avatarUrl ? <img src={avatarUrl} alt="" /> : <Sparkles size={18} aria-hidden="true" />}
          <span>{portraitLabel}</span>
        </button>
        <Button variant="icon" icon={<Settings size={18} aria-hidden="true" />} title="Abrir ajustes" aria-label="Abrir ajustes" onClick={onOpenSettings} />
      </div>
    </header>
  );
}
