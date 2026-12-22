import { LogOut, ShieldCheck } from "lucide-react";
import type { AuthSession } from "../../types";
import { EXPANSION_NAMES } from "../../constants";
import { formatDate } from "../../utils/format";
import { Panel } from "../ui/Panel";
import { Button } from "../ui/Button";

interface AccountFactsCardProps {
  session: AuthSession;
  onLogout: () => void;
}

/** Tarjeta con los datos de la cuenta del servidor y la sesión actual. */
export function AccountFactsCard({ session, onLogout }: AccountFactsCardProps) {
  const account = session.account;
  return (
    <Panel className="account-card">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">Credenciales del reino</p>
          <h3>{account.username}</h3>
        </div>
        <span className="panel-icon"><ShieldCheck size={19} aria-hidden="true" /></span>
      </div>
      <dl className="account-facts">
        <div><dt>ID de cuenta</dt><dd>{account.id}</dd></div>
        <div><dt>Expansión</dt><dd>{EXPANSION_NAMES[account.expansion] ?? "Wrath of the Lich King"}</dd></div>
        <div><dt>Correo</dt><dd>{account.email || "No indicado"}</dd></div>
        <div><dt>Sesión válida hasta</dt><dd>{formatDate(session.expiresAt)}</dd></div>
      </dl>
      <div className="panel-actions">
        <Button variant="quiet" icon={<LogOut size={16} aria-hidden="true" />} onClick={onLogout}>Cerrar sesión</Button>
      </div>
    </Panel>
  );
}
