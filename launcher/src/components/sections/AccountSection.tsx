import { useMemo } from "react";
import { Clock, LogOut, Mail, Wallet } from "lucide-react";
import type { AdminPermissions, AuthSession, CharacterSummary, FocWallet } from "../../types";
import { EXPANSION_NAMES } from "../../constants";
import { formatDate, formatFoc } from "../../utils/format";
import { SectionIntro } from "../ui/SectionIntro";
import { Button } from "../ui/Button";
import { MoneyAmount } from "../ui/MoneyAmount";
import { MedievalIcon } from "../ui/MedievalIcon";
import { AccountFactsCard } from "../account/AccountFactsCard";
import { CharacterListCard } from "../account/CharacterListCard";
import { PasswordCard } from "../account/PasswordCard";

interface AccountSectionProps {
  apiUrl: string;
  session: AuthSession;
  characters: CharacterSummary[] | null;
  loading: boolean;
  error: string | null;
  onReload: () => void;
  onLogout: () => void;
  focWallet: FocWallet | null;
  permissions: AdminPermissions | null;
  gamePath: string;
  portraitAvailable: boolean;
}

/** Sección de cuenta: casa del jugador, héroes, contraseña y acta de la cuenta. */
export function AccountSection({ apiUrl, session, characters, loading, error, onReload, onLogout, focWallet, permissions, gamePath, portraitAvailable }: AccountSectionProps) {
  const account = session.account;
  const isAdmin = permissions?.isAdmin === true;

  const summary = useMemo(() => {
    const list = characters ?? [];
    let online = 0;
    let maxLevel = 0;
    let gold = 0;
    for (const character of list) {
      if (character.online) online += 1;
      if (character.level > maxLevel) maxLevel = character.level;
      gold += Math.max(0, character.money);
    }
    return { total: list.length, online, maxLevel, gold };
  }, [characters]);

  const hasCharacters = characters !== null;
  const focAvailable = focWallet?.enabled ? `${formatFoc(Math.max(0, focWallet.balance - focWallet.reserved), 2)} ${focWallet.name}` : null;

  return (
    <div className="section-stack account-page">
      <SectionIntro
        eyebrow="Cuenta del servidor"
        title="Tu espacio en el reino"
        description="Estos son los datos de tu cuenta y los personajes que el servidor tiene asociados a ella."
      />

      <section className="account-banner" aria-label="Resumen de la cuenta">
        <div className="account-banner-main">
          <div className="account-crest" aria-hidden="true">
            <span className="account-crest-inner"><MedievalIcon name="knight-banner" size={42} /></span>
          </div>
          <div className="account-identity">
            <h3 className="account-house-name">{account.username}</h3>
            <p className="account-meta">
              <span className={`account-role${isAdmin ? " is-admin" : ""}`}>
                <MedievalIcon name={isAdmin ? "crown" : "crested-helmet"} size={14} />
                {isAdmin ? "Administrador del reino" : "Aventurero"}
              </span>
              <span>Cuenta #{account.id}</span>
              <span>{EXPANSION_NAMES[account.expansion] ?? "Wrath of the Lich King"}</span>
              {account.email && <span className="account-meta-mail"><Mail size={13} aria-hidden="true" />{account.email}</span>}
            </p>
          </div>
          <div className="account-banner-actions">
            <span className="account-session"><Clock size={14} aria-hidden="true" />Sesión activa hasta <strong>{formatDate(session.expiresAt)}</strong></span>
            <Button variant="quiet" icon={<LogOut size={16} aria-hidden="true" />} onClick={onLogout}>Cerrar sesión</Button>
          </div>
        </div>

        <div className="account-banner-strip">
          <div className="account-summary" role="list" aria-label="Resumen de la cuenta">
            <div role="listitem">
              <MedievalIcon name="crested-helmet" size={20} />
              <span><small>Personajes</small><strong>{hasCharacters ? summary.total : "—"}</strong></span>
            </div>
            <div role="listitem">
              <MedievalIcon name="crown" size={20} />
              <span><small>Nivel máximo</small><strong>{hasCharacters && summary.total > 0 ? summary.maxLevel : "—"}</strong></span>
            </div>
            <div role="listitem">
              <MedievalIcon name="coins" size={20} />
              <span><small>Oro en la cuenta</small><strong>{hasCharacters ? <MoneyAmount copper={summary.gold} compact /> : "—"}</strong></span>
            </div>
            <div role="listitem">
              <MedievalIcon name="crossed-swords" size={20} />
              <span><small>En línea ahora</small><strong>{hasCharacters ? summary.online : "—"}</strong></span>
            </div>
            <div role="listitem">
              <Wallet size={19} aria-hidden="true" />
              <span><small>Cartera FOC</small><strong>{focAvailable ?? "—"}</strong></span>
            </div>
          </div>
        </div>
      </section>

      <CharacterListCard characters={characters} loading={loading} error={error} onReload={onReload} apiUrl={apiUrl} token={session.token} gamePath={gamePath} portraitAvailable={portraitAvailable} />

      <div className="account-lower">
        <PasswordCard apiUrl={apiUrl} token={session.token} />
        <AccountFactsCard session={session} permissions={permissions} focWallet={focWallet} />
      </div>
    </div>
  );
}

