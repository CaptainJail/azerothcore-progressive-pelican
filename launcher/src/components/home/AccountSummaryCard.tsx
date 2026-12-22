import { ArrowRight, UserPlus } from "lucide-react";
import type { Account, Section } from "../../types";
import { EXPANSION_NAMES } from "../../constants";
import { Panel } from "../ui/Panel";
import { Button } from "../ui/Button";

interface AccountSummaryCardProps {
  account: Account;
  onNavigate: (section: Section) => void;
}

/** Resumen compacto de la cuenta del reino. */
export function AccountSummaryCard({ account, onNavigate }: AccountSummaryCardProps) {
  return (
    <Panel className="realm-card">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">Tu pasaporte</p>
          <h3>Cuenta del reino</h3>
        </div>
        <span className="panel-icon"><UserPlus size={19} aria-hidden="true" /></span>
      </div>
      <dl className="account-facts">
        <div><dt>Usuario</dt><dd>{account.username}</dd></div>
        <div><dt>ID de cuenta</dt><dd>{account.id}</dd></div>
        <div><dt>Expansión</dt><dd>{EXPANSION_NAMES[account.expansion] ?? "Wrath of the Lich King"}</dd></div>
        <div><dt>Correo</dt><dd>{account.email || "No indicado"}</dd></div>
      </dl>
      <Button variant="text" trailing={<ArrowRight size={15} aria-hidden="true" />} onClick={() => onNavigate("account")}>
        Ver personajes y detalles
      </Button>
    </Panel>
  );
}
