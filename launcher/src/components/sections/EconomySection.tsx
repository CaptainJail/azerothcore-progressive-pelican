import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { AlertTriangle, ArrowDownUp, Check, Coins, LoaderCircle, RefreshCw } from "lucide-react";
import type { CharacterSummary, EconomyOperation, EconomyOverview } from "../../types";
import { economyIconUrl, exchangeFoc, getEconomyOverview, sendGold } from "../../api";
import { copperForFocCenti, errorMessage, focInputToCenti, formatDate, formatFoc, formatMoney } from "../../utils/format";
import { Panel } from "../ui/Panel";
import { Button } from "../ui/Button";
import { SectionIntro } from "../ui/SectionIntro";
import { FocCoin } from "../economy/FocCoin";
import { ConfirmDialog } from "../ui/ConfirmDialog";

interface EconomySectionProps {
  apiUrl: string;
  token: string;
  selectedCharacter: CharacterSummary | null;
  onRefreshCharacters: () => void;
}

const STATUS_LABEL: Record<string, string> = {
  pending: "Procesando",
  completed: "Completada",
  failed: "Rechazada",
};

function kindLabel(kind: string): string {
  if (kind === "exchange_gold_to_foc") return "Oro → FOC";
  if (kind === "exchange_foc_to_gold") return "FOC → Oro";
  if (kind === "gold_send") return "Envío de oro";
  if (kind === "vault_deposit") return "Guardar en baúl";
  if (kind === "vault_withdraw") return "Retirar del baúl";
  if (kind === "item_transfer") return "Traspaso de objeto";
  return kind;
}

function operationAmounts(operation: EconomyOperation): { foc: string; gold: string } {
  const fee = operation.feeCopper ?? 0;
  if (operation.kind === "exchange_gold_to_foc") {
    return { foc: `+${formatFoc(operation.amountFoc, 2)}`, gold: `−${formatMoney(operation.amountCopper)}` };
  }
  if (operation.kind === "exchange_foc_to_gold") {
    return { foc: `−${formatFoc(operation.amountFoc, 2)}`, gold: `+${formatMoney(operation.amountCopper)}` };
  }
  if (operation.kind === "gold_send") {
    return { foc: "—", gold: `−${formatMoney(operation.amountCopper + fee)}` };
  }
  if (operation.kind === "item_transfer") {
    return { foc: "—", gold: fee > 0 ? `−${formatMoney(fee)}` : "—" };
  }
  return { foc: "—", gold: "—" };
}

function completedMessage(operation: EconomyOperation): string {
  if (operation.kind === "gold_send") return `Envío de oro completado: ${formatMoney(operation.amountCopper)}. Comisión: ${formatMoney(operation.feeCopper ?? 0)}.`;
  if (operation.kind === "item_transfer") return `Traspaso de objeto completado. Comisión: ${formatMoney(operation.feeCopper ?? 0)}.`;
  if (operation.kind === "vault_deposit") return "Objeto guardado en el baúl.";
  if (operation.kind === "vault_withdraw") return "Objeto retirado del baúl.";
  return `${kindLabel(operation.kind)} completada: ${formatFoc(operation.amountFoc, 2)} FOC por ${formatMoney(operation.amountCopper)}.`;
}

/** Cartera FOC y cambio bidireccional con el oro de los personajes. */
export function EconomySection({ apiUrl, token, selectedCharacter, onRefreshCharacters }: EconomySectionProps) {
  const [overview, setOverview] = useState<EconomyOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [direction, setDirection] = useState<"gold_to_foc" | "foc_to_gold">("gold_to_foc");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [goldTarget, setGoldTarget] = useState("");
  const [goldAmount, setGoldAmount] = useState("");
  const [sendingGold, setSendingGold] = useState(false);
  const [pendingExchange, setPendingExchange] = useState<{
    direction: "gold_to_foc" | "foc_to_gold";
    focCenti: number;
    copper: number;
    rateCopper: number;
    characterName: string;
    characterGuid: number;
  } | null>(null);
  const [exchangeError, setExchangeError] = useState<string | null>(null);
  const [pendingGoldSend, setPendingGoldSend] = useState<{
    characterGuid: number;
    characterName: string;
    targetName: string;
    amountCopper: number;
    feeCopper: number;
  } | null>(null);
  const [goldSendError, setGoldSendError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const previousStatusesRef = useRef<Map<number, string>>(new Map());
  const requestRef = useRef(0);
  const inFlightRef = useRef(false);

  const load = useCallback(async (force = false) => {
    if (inFlightRef.current && !force) return;
    const requestId = ++requestRef.current;
    inFlightRef.current = true;
    try {
      const next = await getEconomyOverview(apiUrl, token);
      if (requestId !== requestRef.current) return;
      setOverview(next);
      setLoadError(null);
      setStale(false);
      const previous = previousStatusesRef.current;
      const finished: EconomyOperation[] = [];
      const failed: EconomyOperation[] = [];
      for (const operation of next.operations) {
        if (previous.get(operation.id) === "pending" && operation.status !== "pending") {
          if (operation.status === "completed") finished.push(operation);
          else failed.push(operation);
        }
      }
      previousStatusesRef.current = new Map(next.operations.map((operation) => [operation.id, operation.status]));
      if (finished.length > 0 || failed.length > 0) {
        onRefreshCharacters();
        window.dispatchEvent(new Event("forja:foc-updated"));
        if (finished.length > 0) setNotice(finished.map(completedMessage).join(" "));
        if (failed.length > 0) setActionError(failed.map((operation) => `Operación #${operation.id} rechazada: ${operation.error || "sin detalle"}.`).join(" "));
      }
    } catch (loadFailure) {
      if (requestId !== requestRef.current) return;
      setLoadError(errorMessage(loadFailure));
      setStale(true);
    } finally {
      if (requestId === requestRef.current) {
        setLoading(false);
        inFlightRef.current = false;
      }
    }
  }, [apiUrl, token, onRefreshCharacters]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, 2500);
    return () => window.clearInterval(timer);
  }, [load]);

  useEffect(() => {
    setNotice(null);
    setActionError(null);
    setLoadError(null);
    setPendingExchange(null);
    setExchangeError(null);
    setPendingGoldSend(null);
    setGoldSendError(null);
    setStale(false);
    requestRef.current += 1;
    inFlightRef.current = false;
  }, [selectedCharacter?.guid]);

  async function handleExchange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedCharacter || !overview || busy || stale) return;
    const focCenti = focInputToCenti(amount);
    if (focCenti === null || focCenti <= 0) {
      setActionError("Escribe una cantidad válida de FOC con hasta dos decimales (por ejemplo 1.25).");
      return;
    }
    const minCenti = Math.round(overview.settings.minFoc * 100);
    const maxCenti = Math.round(overview.settings.maxFocPerOp * 100);
    if (focCenti < minCenti || focCenti > maxCenti) {
      setActionError(`La cantidad debe estar entre ${formatFoc(overview.settings.minFoc, 2)} y ${formatFoc(overview.settings.maxFocPerOp, 2)} FOC.`);
      return;
    }
    const rateCopper = direction === "gold_to_foc" ? overview.settings.buyRateCopper : overview.settings.sellRateCopper;
    const copper = copperForFocCenti(focCenti, rateCopper, direction === "gold_to_foc");
    if (copper <= 0) {
      setActionError("La cantidad produce un importe de oro fuera de rango.");
      return;
    }
    setActionError(null); setNotice(null); setExchangeError(null);
    setPendingExchange({
      direction,
      focCenti,
      copper,
      rateCopper,
      characterName: selectedCharacter.name,
      characterGuid: selectedCharacter.guid,
    });
  }

  async function confirmExchange() {
    if (!pendingExchange || busy || stale) return;
    setBusy(true); setExchangeError(null); setActionError(null); setNotice(null);
    try {
      const operation = await exchangeFoc(apiUrl, token, pendingExchange.characterGuid, pendingExchange.direction, pendingExchange.focCenti / 100, pendingExchange.copper);
      setNotice(`Operación #${operation.id} enviada. El servidor la procesará en unos segundos.`);
      setAmount("");
      setPendingExchange(null);
      await load(true);
      window.dispatchEvent(new Event("forja:foc-updated"));
    } catch (exchangeError) {
      const message = errorMessage(exchangeError);
      setPendingExchange(null);
      setExchangeError(null);
      setActionError(message);
      window.dispatchEvent(new Event("forja:foc-updated"));
      await load(true);
    } finally {
      setBusy(false);
    }
  }

  function handleSendGold(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedCharacter || !overview || sendingGold || stale) return;
    if (!goldTarget.trim()) {
      setActionError("Escribe el personaje destinatario.");
      return;
    }
    const copper = Math.round(Number(goldAmount) * 10000);
    if (!goldAmount.trim() || !Number.isFinite(copper) || !Number.isSafeInteger(copper) || copper <= 0 || copper > 2_000_000_000) {
      setActionError("Escribe una cantidad de oro válida (máximo 200.000 de oro).");
      return;
    }
    setActionError(null); setNotice(null); setGoldSendError(null);
    setPendingGoldSend({
      characterGuid: selectedCharacter.guid,
      characterName: selectedCharacter.name,
      targetName: goldTarget.trim(),
      amountCopper: copper,
      feeCopper: overview.settings.goldSendFeeCopper,
    });
  }

  async function confirmSendGold() {
    if (!pendingGoldSend || sendingGold || stale) return;
    setSendingGold(true); setGoldSendError(null); setActionError(null); setNotice(null);
    try {
      const result = await sendGold(apiUrl, token, pendingGoldSend.characterGuid, pendingGoldSend.targetName, pendingGoldSend.amountCopper, pendingGoldSend.feeCopper);
      setNotice(`Envío #${result.id} a ${result.targetName} preparado. Comisión: ${formatMoney(result.feeCopper)}. Llegará por correo del juego.`);
      setGoldTarget(""); setGoldAmount("");
      setPendingGoldSend(null);
      await load(true);
    } catch (sendError) {
      const message = errorMessage(sendError);
      setPendingGoldSend(null);
      setGoldSendError(null);
      setActionError(message);
      await load(true);
    } finally { setSendingGold(false); }
  }

  const settings = overview?.settings;
  const balance = overview?.wallet.focBalance ?? 0;
  const reserved = overview?.wallet.focReserved ?? 0;
  const amountCenti = focInputToCenti(amount);
  const validQuantity = amountCenti !== null && amountCenti > 0;
  const minFocCenti = settings ? Math.round(settings.minFoc * 100) : 0;
  const maxFocCenti = settings ? Math.round(settings.maxFocPerOp * 100) : 0;
  const withinLimits = validQuantity && amountCenti >= minFocCenti && amountCenti <= maxFocCenti;
  const buyCost = validQuantity && settings ? copperForFocCenti(amountCenti, settings.buyRateCopper, true) : 0;
  const sellYield = validQuantity && settings ? copperForFocCenti(amountCenti, settings.sellRateCopper, false) : 0;
  const iconUrl = economyIconUrl(apiUrl, overview?.iconUrl ?? null);
  const goldCopper = Math.round(Number(goldAmount) * 10000);
  const validGoldSend = Boolean(goldTarget.trim()) && Boolean(goldAmount.trim()) && Number.isFinite(goldCopper) && Number.isSafeInteger(goldCopper) && goldCopper > 0 && goldCopper <= 2_000_000_000;
  const unavailable = busy || sendingGold || stale;

  return (
    <div className="section-stack economy-stack">
      <SectionIntro eyebrow="Economía del reino" title="Cartera FOC" description="Compra FOC con el oro de tus personajes o convierte tus FOC en oro del juego. Todas las operaciones quedan registradas." />

      {loading && !overview && <div className="inline-state"><LoaderCircle size={18} className="spin" aria-hidden="true" /> Cargando cartera FOC…</div>}
      {loadError && <div className="form-error" role="alert"><AlertTriangle size={17} aria-hidden="true" /><span>{loadError}</span></div>}
      {stale && overview && <p className="form-hint form-hint-warn">Los datos mostrados pueden estar desactualizados. Los cambios quedan deshabilitados hasta recuperar la conexión con el servidor.</p>}
      {actionError && <div className="form-error" role="alert"><AlertTriangle size={17} aria-hidden="true" /><span>{actionError}</span></div>}
      {notice && <div className="form-notice" role="status"><Check size={17} aria-hidden="true" /><span>{notice}</span></div>}

      {overview && settings && (
        <>
          <div className="economy-grid">
            <Panel className="economy-wallet-card">
              <div className="panel-heading">
                <div><p className="eyebrow">Saldo disponible</p><h3>Cartera FOC</h3></div>
                <span className="panel-icon"><Coins size={19} aria-hidden="true" /></span>
              </div>
              <div className="economy-balance">
                <FocCoin iconUrl={iconUrl} size={52} />
                <div>
                  <strong>{formatFoc(balance, 2)} <em>{settings.name}</em></strong>
                  <small>{reserved > 0 ? `${formatFoc(reserved, 2)} ${settings.name} reservados en operaciones` : "Sin fondos reservados"}</small>
                </div>
              </div>
              <dl className="economy-rates">
                <div><dt>Comprar 1 FOC</dt><dd>{formatMoney(settings.buyRateCopper)} en oro</dd></div>
                <div><dt>Vender 1 FOC</dt><dd>{formatMoney(settings.sellRateCopper)} en oro</dd></div>
                <div><dt>Límites por operación</dt><dd>{formatFoc(settings.minFoc, 2)} – {formatFoc(settings.maxFocPerOp, 2)} {settings.name}</dd></div>
              </dl>
              <p className="form-hint">La diferencia entre la tasa de compra y la de venta es la comisión por cambio. Los cambios se aplican al personaje seleccionado en la barra superior.</p>
            </Panel>

            <Panel className="economy-exchange-card">
              <div className="panel-heading">
                <div><p className="eyebrow">Tipo de cambio</p><h3>Cambiar divisa</h3></div>
                <span className="panel-icon"><ArrowDownUp size={19} aria-hidden="true" /></span>
              </div>
              {!settings.enabled ? (
                <p className="form-hint form-hint-warn">El intercambio FOC está desactivado temporalmente por administración.</p>
              ) : !selectedCharacter ? (
                <p className="form-hint">Selecciona un personaje en la barra superior para usar su oro.</p>
              ) : (
                <form className="economy-form" onSubmit={handleExchange}>
                  <div className="economy-direction" role="group" aria-label="Dirección del cambio">
                    <button type="button" className={direction === "gold_to_foc" ? "active" : ""} aria-pressed={direction === "gold_to_foc"} onClick={() => setDirection("gold_to_foc")}>Oro → FOC</button>
                    <button type="button" className={direction === "foc_to_gold" ? "active" : ""} aria-pressed={direction === "foc_to_gold"} onClick={() => setDirection("foc_to_gold")}>FOC → Oro</button>
                  </div>
                  <p className="small-muted">
                    {direction === "gold_to_foc"
                      ? `Se descontará oro de ${selectedCharacter.name} y se acreditará FOC a tu cuenta.`
                      : `Se descontarán tus FOC y se entregará oro a ${selectedCharacter.name}.`}
                  </p>
                  <label className="field-label" htmlFor="economy-amount">Cantidad de FOC</label>
                  <div className="economy-amount-row">
                    <FocCoin iconUrl={iconUrl} size={26} />
                    <input id="economy-amount" type="number" inputMode="decimal" min={settings.minFoc} max={settings.maxFocPerOp} step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="0.00" disabled={unavailable} />
                    <span>{settings.name}</span>
                  </div>
                  {validQuantity && (
                    <p className="economy-preview">
                      {direction === "gold_to_foc"
                        ? <>Pagarás <strong>{formatMoney(buyCost)}</strong> desde {selectedCharacter.name}.</>
                        : <>Recibirás <strong>{formatMoney(sellYield)}</strong> en {selectedCharacter.name}.</>}
                    </p>
                  )}
                  <Button type="submit" variant="primary" loading={busy} icon={<ArrowDownUp size={16} aria-hidden="true" />} disabled={!withinLimits || unavailable || (direction === "gold_to_foc" ? buyCost <= 0 : sellYield <= 0)}>Cambiar</Button>
                  <p className="form-hint">El {settings.name} admite hasta dos decimales. El servidor procesa la operación en el juego y comprueba el oro real del personaje antes de completarla.</p>
                </form>
              )}
            </Panel>
          </div>

          <Panel className="economy-history-card">
            <div className="economy-gold-send">
              <div className="panel-heading"><div><p className="eyebrow">Correo del juego</p><h3>Enviar oro a un personaje</h3></div><span className="panel-icon"><Coins size={19} aria-hidden="true" /></span></div>
              {!selectedCharacter ? (
                <p className="form-hint">Selecciona el personaje emisor en la barra superior.</p>
              ) : (
                <form className="economy-form" onSubmit={handleSendGold}>
                  <p className="small-muted">Se descontará el oro de <strong>{selectedCharacter.name}</strong> y se enviará por correo real de WoW. Comisión: {formatMoney(settings.goldSendFeeCopper)}.</p>
                  <div className="economy-admin-grid">
                    <label className="admin-field"><span>Personaje destinatario</span><input value={goldTarget} onChange={(event) => setGoldTarget(event.target.value)} placeholder="Nombre exacto" maxLength={64} /></label>
                    <label className="admin-field"><span>Oro a enviar</span><input type="number" min="0.0001" step="0.0001" value={goldAmount} onChange={(event) => setGoldAmount(event.target.value)} placeholder="0" /></label>
                  </div>
                  <div className="panel-actions"><Button type="submit" variant="primary" loading={sendingGold} disabled={!validGoldSend || unavailable}>Enviar oro por correo</Button></div>
                </form>
              )}
            </div>
            <div className="panel-heading">
              <div><p className="eyebrow">Movimientos</p><h3>Historial de cambios</h3></div>
              <Button variant="quiet" icon={<RefreshCw size={15} aria-hidden="true" />} onClick={() => void load()}>Actualizar</Button>
            </div>
            {overview.operations.length === 0 ? (
              <p className="small-muted">Aún no has hecho cambios de FOC.</p>
            ) : (
              <div className="economy-table-wrap">
                <table className="economy-table">
                  <thead><tr><th>#</th><th>Fecha</th><th>Operación</th><th>FOC</th><th>Oro</th><th>Estado</th></tr></thead>
                  <tbody>
                    {overview.operations.map((operation) => {
                      const amounts = operationAmounts(operation);
                      const fee = operation.feeCopper ?? 0;
                      return (
                        <tr key={operation.id}>
                          <td>#{operation.id}</td>
                          <td>{formatDate(operation.createdAt)}</td>
                          <td>{kindLabel(operation.kind)}</td>
                          <td>{amounts.foc}</td>
                          <td title={fee > 0 ? `Comisión: ${formatMoney(fee)}` : undefined}>{amounts.gold}{fee > 0 && operation.kind !== "item_transfer" ? <small> incl. comisión {formatMoney(fee)}</small> : null}</td>
                          <td><span className={`economy-status economy-status-${operation.status}`} title={operation.error || undefined}>{STATUS_LABEL[operation.status] || operation.status}{operation.error ? ` · ${operation.error}` : ""}</span></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </>
      )}

      <ConfirmDialog
        open={Boolean(pendingExchange)}
        title={pendingExchange?.direction === "foc_to_gold" ? "Confirmar venta de FOC" : "Confirmar compra de FOC"}
        eyebrow="Cambio de moneda"
        icon={<ArrowDownUp size={23} aria-hidden="true" />}
        tone="gold"
        confirmLabel={pendingExchange?.direction === "foc_to_gold" ? "Confirmar venta" : "Confirmar compra"}
        cancelLabel="Volver"
        busy={busy}
        error={exchangeError}
        confirmDisabled={stale}
        onCancel={() => {
          if (busy) return;
          setPendingExchange(null);
          setExchangeError(null);
        }}
        onConfirm={() => void confirmExchange()}
      >
        {pendingExchange && settings && (
          <>
            <p>
              {pendingExchange.direction === "gold_to_foc"
                ? <>Vas a comprar <strong>{formatFoc(pendingExchange.focCenti / 100, 2)} {settings.name}</strong> pagando con el oro de <strong>{pendingExchange.characterName}</strong>.</>
                : <>Vas a vender <strong>{formatFoc(pendingExchange.focCenti / 100, 2)} {settings.name}</strong> de tu cartera y recibir oro en <strong>{pendingExchange.characterName}</strong>.</>}
            </p>
            <div className="confirm-summary">
              {pendingExchange.direction === "gold_to_foc" ? (
                <>
                  <div className="confirm-summary-line"><span>Pagas desde {pendingExchange.characterName}</span><strong>−{formatMoney(pendingExchange.copper)}</strong></div>
                  <div className="confirm-summary-line"><span>Recibes en tu cartera</span><strong>+{formatFoc(pendingExchange.focCenti / 100, 2)} {settings.name}</strong></div>
                </>
              ) : (
                <>
                  <div className="confirm-summary-line"><span>Entregas de tu cartera</span><strong>−{formatFoc(pendingExchange.focCenti / 100, 2)} {settings.name}</strong></div>
                  <div className="confirm-summary-line"><span>Recibes en {pendingExchange.characterName}</span><strong>+{formatMoney(pendingExchange.copper)}</strong></div>
                </>
              )}
              <div className="confirm-summary-line"><span>Tasa aplicada</span><strong>{formatMoney(pendingExchange.rateCopper)} por 1 {settings.name}</strong></div>
            </div>
            <p className="confirm-warning"><AlertTriangle size={16} aria-hidden="true" style={{ flex: "none", marginTop: 2 }} /><span>El cambio es definitivo una vez procesado. El servidor comprobará el saldo real del personaje y puede rechazarlo si ya no está disponible.</span></p>
          </>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={Boolean(pendingGoldSend)}
        title="Confirmar envío de oro"
        eyebrow="Correo del juego"
        icon={<Coins size={23} aria-hidden="true" />}
        tone="gold"
        confirmLabel={pendingGoldSend ? `Enviar ${formatMoney(pendingGoldSend.amountCopper)}` : "Enviar oro"}
        cancelLabel="Volver"
        busy={sendingGold}
        error={goldSendError}
        confirmDisabled={stale}
        onCancel={() => {
          if (sendingGold) return;
          setPendingGoldSend(null);
          setGoldSendError(null);
        }}
        onConfirm={() => void confirmSendGold()}
      >
        {pendingGoldSend && (
          <>
            <p>Vas a enviar oro por correo del juego desde <strong>{pendingGoldSend.characterName}</strong> a <strong>{pendingGoldSend.targetName}</strong>.</p>
            <div className="confirm-summary">
              <div className="confirm-summary-line"><span>Importe enviado</span><strong>{formatMoney(pendingGoldSend.amountCopper)}</strong></div>
              <div className="confirm-summary-line"><span>Comisión</span><strong>{formatMoney(pendingGoldSend.feeCopper)}</strong></div>
              <div className="confirm-summary-line"><span>Total descontado</span><strong>{formatMoney(pendingGoldSend.amountCopper + pendingGoldSend.feeCopper)}</strong></div>
            </div>
            <p className="confirm-warning"><AlertTriangle size={16} aria-hidden="true" style={{ flex: "none", marginTop: 2 }} /><span>Comprueba que el nombre del destinatario es exacto. El envío es definitivo y se entregará por correo del juego; si el correo no se puede crear, el servidor devuelve el oro.</span></p>
          </>
        )}
      </ConfirmDialog>
    </div>
  );
}
