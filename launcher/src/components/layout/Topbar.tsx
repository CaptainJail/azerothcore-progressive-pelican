import type { CharacterSummary, FocWallet, Health, Section } from "../../types";
import { SECTION_META, SERVER_NAME } from "../../constants";
import { StatusBadge } from "../ui/StatusBadge";
import { CharacterSwitcher } from "../account/CharacterSwitcher";
import { FocCoin } from "../economy/FocCoin";
import { formatFoc } from "../../utils/format";

interface TopbarProps {
  section: Section;
  health: Health | null;
  healthError: string | null;
  characters: CharacterSummary[] | null;
  charactersLoading: boolean;
  charactersError: string | null;
  selectedGuid: number | null;
  onSelectCharacter: (guid: number) => void;
  avatarUrl: string | null;
  focWallet: FocWallet | null;
  onOpenWallet: () => void;
}

/** Cabecera del área principal: ubicación actual, estado y acceso a secciones. */
export function Topbar({ section, health, healthError, characters, charactersLoading, charactersError, selectedGuid, onSelectCharacter, avatarUrl, focWallet, onOpenWallet }: TopbarProps) {
  const meta = SECTION_META[section];
  const focBalanceLabel = focWallet ? formatFoc(focWallet.balance, 2) : "";
  const focReservedLabel = focWallet ? formatFoc(focWallet.reserved, 2) : "";
  return (
    <header className="topbar">
      <div className="topbar-crumb">
        <span className="topbar-realm">{SERVER_NAME}</span>
        <span className="topbar-sep" aria-hidden="true">/</span>
        <span className="topbar-section">{meta.label}</span>
      </div>
      <div className="topbar-actions">
        {focWallet && (
          <button type="button" className="topbar-foc" onClick={onOpenWallet} title={`Cartera FOC: ${focBalanceLabel} ${focWallet.name}${focWallet.reserved > 0 ? ` · ${focReservedLabel} reservados` : ""}`} aria-label={`Cartera FOC, saldo ${focBalanceLabel} ${focWallet.name}. Abrir cartera`}>
            <FocCoin iconUrl={focWallet.iconUrl} size={22} />
            <span className="topbar-foc-balance">{focBalanceLabel}</span>
            <em>{focWallet.name}</em>
          </button>
        )}
        <CharacterSwitcher characters={characters} selectedGuid={selectedGuid} loading={charactersLoading} error={charactersError} onSelect={onSelectCharacter} avatarUrl={avatarUrl} />
        {/* El estado del reino vive en la barra lateral; aquí solo asoma si hay un problema. */}
        {!health?.ok && (
          <div className="topbar-status">
            <StatusBadge state={healthError ? "offline" : "pending"} label={healthError ? "Servidor sin conexión" : "Conectando"} />
          </div>
        )}
      </div>
    </header>
  );
}
