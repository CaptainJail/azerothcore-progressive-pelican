import { useCallback, useEffect, useState } from "react";
import { getWallet, listCharacters, type CharacterSummary, type FocWallet, type Session } from "../api";
import { className, formatFoc, formatMoney, nameInitial, raceName } from "../format";
import { ChangePasswordForm } from "./ChangePasswordForm";
import { Panel } from "./ui/Panel";
import { WaxSeal } from "./ui/WaxSeal";
import { MedievalIcon } from "./MedievalIcon";

interface AccountPanelProps {
  session: Session;
  onLogout: () => void;
}

export function AccountPanel({ session, onLogout }: AccountPanelProps) {
  const [characters, setCharacters] = useState<CharacterSummary[] | null>(null);
  const [wallet, setWallet] = useState<FocWallet | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [changingPassword, setChangingPassword] = useState(false);
  const [passwordNotice, setPasswordNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    setWalletError(null);
    // Personajes y cartera se cargan de forma independiente: un fallo no oculta el otro.
    const [charsResult, walletResult] = await Promise.allSettled([listCharacters(session.token), getWallet(session.token)]);
    if (charsResult.status === "fulfilled") setCharacters(charsResult.value);
    else setError(charsResult.reason instanceof Error ? charsResult.reason.message : "No se pudo cargar tu lista de personajes.");
    if (walletResult.status === "fulfilled") setWallet(walletResult.value);
    else setWalletError("No se pudo consultar la cartera FOC. Inténtalo de nuevo.");
  }, [session.token]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="account-page">
      <div className="account-head panel">
        <span className="account-avatar" aria-hidden="true">{nameInitial(session.account.username)}</span>
        <div>
          <p className="eyebrow">Tu cuenta</p>
          <h1>{session.account.username}</h1>
          <p className="small-muted">ID {session.account.id} · Expansión WotLK{session.account.email ? ` · ${session.account.email}` : ""}</p>
        </div>
        <div className="account-head-actions">
          <WaxSeal label="Cuenta activa" tone="green" />
          <button type="button" className="btn btn-quiet" onClick={() => { setChangingPassword((value) => !value); setPasswordNotice(null); }}>Cambiar contraseña</button>
          <button type="button" className="btn btn-quiet" onClick={onLogout}>Cerrar sesión</button>
        </div>
      </div>

      {changingPassword && (
        <div className="panel">
          <ChangePasswordForm
            token={session.token}
            onDone={() => { setChangingPassword(false); setPasswordNotice("Contraseña actualizada. Ya puedes usar la nueva en el launcher y en el juego."); }}
            onCancel={() => setChangingPassword(false)}
          />
        </div>
      )}
      {passwordNotice && <p className="form-notice" role="status">{passwordNotice}</p>}
      {error && <p className="form-error" role="alert">{error}</p>}

      <div className="account-grid">
        <Panel className="account-characters" aria-labelledby="chars-title">
          <div className="panel-heading">
            <h2 id="chars-title">Tus personajes</h2>
            <button type="button" className="btn btn-quiet btn-small" onClick={() => void load()}>Actualizar</button>
          </div>
          {characters === null && !error && <p className="small-muted">Cargando personajes.</p>}
          {characters !== null && characters.length === 0 && <p className="small-muted">Aún no tienes personajes en este reino. Crea uno al entrar al juego.</p>}
          {characters !== null && characters.length > 0 && (
            <ul className="character-list">
              {characters.map((character) => (
                <li className="character-row" key={character.guid}>
                  <span className="character-avatar" aria-hidden="true">{nameInitial(character.name)}</span>
                  <div className="character-copy">
                    <strong>{character.name}</strong>
                    <small>Nv. {character.level} · {raceName(character.race)} · {className(character.class)}</small>
                    <small>{character.online ? "En línea" : "Desconectado"}</small>
                  </div>
                  <span className="character-gold">{formatMoney(character.money)}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel className="account-wallet" aria-labelledby="wallet-title">
          <h2 id="wallet-title">Cartera FOC</h2>
          {wallet === null && !error && <p className="small-muted">Cargando cartera.</p>}
          {wallet !== null && wallet.enabled && (
            <>
              <p className="wallet-balance"><MedievalIcon name="coins" size={24} /> <span className="wallet-value">{formatFoc(wallet.balance)}</span> <small>FOC disponibles</small></p>
              {wallet.reserved > 0 && <p className="small-muted">{formatFoc(wallet.reserved)} FOC reservados en operaciones.</p>}
              <p className="form-hint">El FOC se consigue solo con oro del juego. No se compra por dinero real.</p>
            </>
          )}
          {wallet !== null && !wallet.enabled && <p className="small-muted">La economía FOC todavía no está habilitada en este reino.</p>}
          {walletError && <p className="form-error" role="alert">{walletError}</p>}
        </Panel>
      </div>
    </div>
  );
}
