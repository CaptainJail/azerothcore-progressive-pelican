import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { AlertTriangle, ArrowDownUp, Check, Coins, LoaderCircle, RefreshCw } from "lucide-react";
import type { CharacterSummary, EconomyOverview } from "../../types";
import { economyIconUrl, exchangeFoc, getEconomyOverview, sendGold } from "../../api";
import { errorMessage, formatDate, formatMoney } from "../../utils/format";
import { Panel } from "../ui/Panel";
import { Button } from "../ui/Button";
import { SectionIntro } from "../ui/SectionIntro";
import { FocCoin } from "../economy/FocCoin";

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

/** Cartera FOC y cambio bidireccional con el oro de los personajes. */
export function EconomySection({ apiUrl, token, selectedCharacter, onRefreshCharacters }: EconomySectionProps) {
  const [overview, setOverview] = useState<EconomyOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [direction, setDirection] = useState<"gold_to_foc" | "foc_to_gold">("gold_to_foc");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [goldTarget, setGoldTarget] = useState("");
  const [goldAmount, setGoldAmount] = useState("");
  const [sendingGold, setSendingGold] = useState(false);
  const wasPendingRef = useRef(false);

  const load = useCallback(async () => {
    try {
      const next = await getEconomyOverview(apiUrl, token);
      setOverview(next);
      setError(null);
      const pendingNow = next.operations.some((operation) => operation.status === "pending");
      if (wasPendingRef.current && !pendingNow) {
        onRefreshCharacters();
        window.dispatchEvent(new Event("forja:foc-updated"));
        const last = next.operations[0];
        if (last?.status === "completed") setNotice(`${kindLabel(last.kind)} completada: ${last.amountFoc} FOC.`);
        else if (last?.status === "failed") setError(last.error || "La operación fue rechazada.");
      }
      wasPendingRef.current = pendingNow;
    } catch (loadError) {
      setError(errorMessage(loadError));
    } finally {
      setLoading(false);
    }
  }, [apiUrl, token, onRefreshCharacters]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, 2500);
    return () => window.clearInterval(timer);
  }, [load]);

  useEffect(() => {
    setNotice(null);
    setError(null);
  }, [selectedCharacter?.guid]);

  async function handleExchange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedCharacter || !overview || busy) return;
    const quantity = Math.floor(Number(amount));
    if (!Number.isFinite(quantity) || quantity <= 0) {
      setError("Escribe una cantidad válida de FOC.");
      return;
    }
    setBusy(true); setError(null); setNotice(null);
    try {
      const operation = await exchangeFoc(apiUrl, token, selectedCharacter.guid, direction, quantity);
      setNotice(`Operación #${operation.id} enviada. El servidor la procesará en unos segundos.`);
      setAmount("");
      await load();
      window.dispatchEvent(new Event("forja:foc-updated"));
    } catch (exchangeError) {
      setError(errorMessage(exchangeError));
    } finally {
      setBusy(false);
    }
  }

  async function handleSendGold(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedCharacter || sendingGold) return;
    const copper = Math.round(Number(goldAmount) * 10000);
    if (!goldTarget.trim() || !Number.isFinite(copper) || copper <= 0) {
      setError("Escribe el personaje destinatario y una cantidad de oro válida.");
      return;
    }
    setSendingGold(true); setError(null); setNotice(null);
    try {
      const result = await sendGold(apiUrl, token, selectedCharacter.guid, goldTarget.trim(), copper);
      setNotice(`Envío #${result.id} a ${result.targetName} preparado. Comisión: ${formatMoney(result.feeCopper)}. Llegará por correo del juego.`);
      setGoldTarget(""); setGoldAmount("");
      await load();
    } catch (sendError) {
      setError(errorMessage(sendError));
    } finally { setSendingGold(false); }
  }

  const settings = overview?.settings;
  const balance = overview?.wallet.focBalance ?? 0;
  const reserved = overview?.wallet.focReserved ?? 0;
  const quantity = Math.floor(Number(amount));
  const validQuantity = Number.isFinite(quantity) && quantity > 0;
  const buyCost = validQuantity && settings ? quantity * settings.buyRateCopper : 0;
  const sellYield = validQuantity && settings ? quantity * settings.sellRateCopper : 0;
  const iconUrl = economyIconUrl(apiUrl, overview?.iconUrl ?? null);

  return (
    <div className="section-stack economy-stack">
      <SectionIntro eyebrow="Economía del reino" title="Cartera FOC" description="Compra FOC con el oro de tus personajes o convierte tus FOC en oro del juego. Todas las operaciones quedan registradas." />

      {loading && !overview && <div className="inline-state"><LoaderCircle size={18} className="spin" aria-hidden="true" /> Cargando cartera FOC…</div>}
      {error && <div className="form-error" role="alert"><AlertTriangle size={17} aria-hidden="true" /><span>{error}</span></div>}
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
                  <strong>{balance.toLocaleString("es")} <em>{settings.name}</em></strong>
                  <small>{reserved > 0 ? `${reserved.toLocaleString("es")} FOC reservados en operaciones` : "Sin fondos reservados"}</small>
                </div>
              </div>
              <dl className="economy-rates">
                <div><dt>Comprar 1 FOC</dt><dd>{formatMoney(settings.buyRateCopper)} en oro</dd></div>
                <div><dt>Vender 1 FOC</dt><dd>{formatMoney(settings.sellRateCopper)} en oro</dd></div>
                <div><dt>Límites por operación</dt><dd>{settings.minFoc.toLocaleString("es")} – {settings.maxFocPerOp.toLocaleString("es")} FOC</dd></div>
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
                    <button type="button" className={direction === "gold_to_foc" ? "active" : ""} onClick={() => setDirection("gold_to_foc")}>Oro → FOC</button>
                    <button type="button" className={direction === "foc_to_gold" ? "active" : ""} onClick={() => setDirection("foc_to_gold")}>FOC → Oro</button>
                  </div>
                  <p className="small-muted">
                    {direction === "gold_to_foc"
                      ? `Se descontará oro de ${selectedCharacter.name} y se acreditará FOC a tu cuenta.`
                      : `Se descontarán tus FOC y se entregará oro a ${selectedCharacter.name}.`}
                  </p>
                  <label className="field-label" htmlFor="economy-amount">Cantidad de FOC</label>
                  <div className="economy-amount-row">
                    <FocCoin iconUrl={iconUrl} size={26} />
                    <input id="economy-amount" type="number" inputMode="numeric" min={settings.minFoc} max={settings.maxFocPerOp} step={1} value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="0" disabled={busy} />
                    <span>{settings.name}</span>
                  </div>
                  {validQuantity && (
                    <p className="economy-preview">
                      {direction === "gold_to_foc"
                        ? <>Pagarás <strong>{formatMoney(buyCost)}</strong> desde {selectedCharacter.name}.</>
                        : <>Recibirás <strong>{formatMoney(sellYield)}</strong> en {selectedCharacter.name}.</>}
                    </p>
                  )}
                  <Button type="submit" variant="primary" loading={busy} icon={<ArrowDownUp size={16} aria-hidden="true" />} disabled={!validQuantity || quantity < settings.minFoc || quantity > settings.maxFocPerOp}>Cambiar</Button>
                  <p className="form-hint">El servidor procesa la operación en el juego y comprueba el oro real del personaje antes de completarla.</p>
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
                  <div className="panel-actions"><Button type="submit" variant="primary" loading={sendingGold} disabled={!goldTarget.trim() || !goldAmount}>Enviar oro por correo</Button></div>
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
                    {overview.operations.map((operation) => (
                      <tr key={operation.id}>
                        <td>#{operation.id}</td>
                        <td>{formatDate(operation.createdAt)}</td>
                        <td>{kindLabel(operation.kind)}</td>
                        <td>{operation.kind === "exchange_gold_to_foc" ? "+" : "−"}{operation.amountFoc.toLocaleString("es")}</td>
                        <td>{operation.kind === "exchange_gold_to_foc" ? "−" : "+"}{formatMoney(operation.amountCopper)}</td>
                        <td><span className={`economy-status economy-status-${operation.status}`} title={operation.error || undefined}>{STATUS_LABEL[operation.status] || operation.status}{operation.error ? ` · ${operation.error}` : ""}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </>
      )}
    </div>
  );
}
