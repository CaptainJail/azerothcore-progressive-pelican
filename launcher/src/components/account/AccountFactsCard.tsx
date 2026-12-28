import { ShieldCheck } from "lucide-react";
import type { AdminPermissions, AuthSession, FocWallet } from "../../types";
import { EXPANSION_NAMES } from "../../constants";
import { formatDate, formatFoc } from "../../utils/format";
import { Panel } from "../ui/Panel";
import { MedievalIcon } from "../ui/MedievalIcon";

interface AccountFactsCardProps {
  session: AuthSession;
  permissions: AdminPermissions | null;
  focWallet: FocWallet | null;
}

/** Acta de la cuenta: credenciales, rol, seguridad y cartera FOC. */
export function AccountFactsCard({ session, permissions, focWallet }: AccountFactsCardProps) {
  const account = session.account;
  const focLabel = focWallet
    ? focWallet.enabled
      ? `${formatFoc(Math.max(0, focWallet.balance - focWallet.reserved), 2)} ${focWallet.name} disponibles`
      : "Desactivada"
    : "Consultando…";
  return (
    <Panel className="account-ledger" as="article">
      <div className="account-section-head">
        <div className="account-section-title">
          <span className="account-section-icon" aria-hidden="true"><ShieldCheck size={20} /></span>
          <div><h3>Acta de la cuenta</h3><p>Datos que el servidor del reino tiene registrados.</p></div>
        </div>
      </div>
      <dl className="account-ledger-list">
        <div><dt>ID de cuenta</dt><dd>#{account.id}</dd></div>
        <div><dt>Expansión</dt><dd>{EXPANSION_NAMES[account.expansion] ?? "Wrath of the Lich King"}</dd></div>
        <div><dt>Correo</dt><dd>{account.email || "No indicado"}</dd></div>
        <div><dt>Rol</dt><dd>{permissions ? (permissions.isAdmin ? "Administrador" : "Aventurero") : "Consultando…"}</dd></div>
        <div><dt>Verificación en dos pasos</dt><dd>{permissions ? (permissions.totpEnrolled ? "Activada" : "No activada") : "Consultando…"}</dd></div>
        <div><dt>Sesión válida hasta</dt><dd>{formatDate(session.expiresAt)}</dd></div>
        <div className="account-ledger-foc">
          <dt>Cartera FOC</dt>
          <dd>{focWallet ? <><MedievalIcon name="coins" size={15} /> {focLabel}</> : "Consultando…"}</dd>
        </div>
      </dl>
    </Panel>
  );
}
