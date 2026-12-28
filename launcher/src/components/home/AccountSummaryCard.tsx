import type { Account, FocWallet, Section } from "../../types";
import { EXPANSION_NAMES } from "../../constants";
import { formatFoc } from "../../utils/format";
import { Panel } from "../ui/Panel";
import { MedievalIcon } from "../ui/MedievalIcon";

interface AccountSummaryCardProps {
  account: Account;
  focWallet: FocWallet | null;
  isAdmin: boolean;
  onNavigate: (section: Section) => void;
}

/** Resumen de la cuenta y accesos directos a las secciones relacionadas. */
export function AccountSummaryCard({ account, focWallet, isAdmin, onNavigate }: AccountSummaryCardProps) {
  const focLabel = focWallet
    ? focWallet.enabled
      ? `${formatFoc(Math.max(0, focWallet.balance - focWallet.reserved), 2)} ${focWallet.name}`
      : "Desactivada"
    : "Consultando…";
  return (
    <Panel className="home-account" as="section" aria-label="Tu cuenta">
      <div className="home-account-head">
        <span className="home-account-crest" aria-hidden="true"><MedievalIcon name="knight-banner" size={26} /></span>
        <div>
          <h3>{account.username}</h3>
          <p>Cuenta #{account.id} · {EXPANSION_NAMES[account.expansion] ?? "Wrath of the Lich King"}</p>
        </div>
      </div>
      <dl className="home-account-facts">
        <div><dt>Correo</dt><dd>{account.email || "No indicado"}</dd></div>
        <div><dt>Cartera FOC</dt><dd><MedievalIcon name="coins" size={15} /> {focLabel}</dd></div>
      </dl>
      <div className="home-account-links">
        <button type="button" className="home-link-tile" onClick={() => onNavigate("account")}>
          <MedievalIcon name="crested-helmet" size={22} />
          <span><strong>Cuenta</strong><small>Perfil, héroes y contraseña</small></span>
        </button>
        <button type="button" className="home-link-tile" onClick={() => onNavigate("settings")}>
          <MedievalIcon name="cog" size={22} />
          <span><strong>Ajustes</strong><small>Servidor y carpeta del juego</small></span>
        </button>
        {isAdmin && (
          <button type="button" className="home-link-tile" onClick={() => onNavigate("admin")}>
            <MedievalIcon name="crown" size={22} />
            <span><strong>Administración</strong><small>Usuarios, economía y ajustes</small></span>
          </button>
        )}
      </div>
    </Panel>
  );
}
