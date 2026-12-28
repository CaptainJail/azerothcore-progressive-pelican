import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Check, Coins, LoaderCircle, RefreshCw } from "lucide-react";
import type { AuctionHouseItem, CharacterSummary, MarketOperation, MarketStatus } from "../../types";
import { getMarketOperation, getMarketStatus, submitMarketOrder } from "../../api";
import { errorMessage, formatMoney } from "../../utils/format";
import { Button } from "../ui/Button";
import { ConfirmDialog } from "../ui/ConfirmDialog";

interface MarketTradePanelProps {
  apiUrl: string;
  token: string;
  character: CharacterSummary;
  auction: AuctionHouseItem;
  onCompleted: () => void;
  onClose: () => void;
}

type TradeMode = "bid" | "buyout";

interface PendingIntent {
  key: string;
  signature: string;
  operationId?: number;
  storedAt: number;
}

const TERMINAL = new Set(["completed", "failed", "cancelled"]);
const MAX_POLL_FAILURES = 5;

function newKey(): string {
  const random = typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return `launcher-${random}`.slice(0, 128);
}

/** La misma fórmula entera del núcleo: 5 % de la puja actual, mínimo 1 cobre. */
function minNextBid(currentBid: number): number {
  const outbid = Math.floor(currentBid * 5 / 100);
  return currentBid + (outbid || 1);
}

function minimumOffer(auction: AuctionHouseItem): number {
  return auction.currentBid > auction.startBid ? minNextBid(auction.currentBid) : auction.startBid;
}

function copperToGoldInput(copper: number): string {
  const whole = Math.floor(copper / 10000);
  const fraction = String(copper % 10000).padStart(4, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : String(whole);
}

export function goldInputToCopper(raw: string): number | null {
  const normalized = raw.trim().replace(",", ".");
  if (!/^\d+(\.\d{1,4})?$/.test(normalized)) return null;
  const [whole, fraction = ""] = normalized.split(".");
  if (whole.length > 8) return null;
  const copper = Number(whole) * 10000 + Number(fraction.padEnd(4, "0"));
  return Number.isSafeInteger(copper) && copper <= 2147483647 ? copper : null;
}

function statusLabel(operation: MarketOperation): string {
  switch (operation.status) {
    case "pending": return "En cola";
    case "processing": return "Procesando";
    case "completed": return "Completada";
    case "failed": return "Rechazada";
    default: return "Cancelada";
  }
}

function failureLabel(operation: MarketOperation): string {
  const messages: Record<string, string> = {
    INSUFFICIENT_FUNDS: "El personaje no tiene oro suficiente.",
    BID_TOO_LOW: "Otra puja superó tu oferta antes de procesarla.",
    BID_INCREMENT: "La oferta no alcanza el incremento mínimo.",
    AUCTION_NOT_FOUND: "La subasta ya no existe o caducó.",
    STALE_AUCTION: "La subasta cambió. Actualiza el catálogo y vuelve a intentarlo.",
    BUYOUT_CHANGED: "El precio de compra inmediata cambió.",
    BUYOUT_UNAVAILABLE: "La subasta ya no tiene compra inmediata.",
    CHARACTER_MUST_BE_OFFLINE: "Cierra el juego con ese personaje antes de operar.",
    CANNOT_BID_OWN_AUCTION: "No puedes operar sobre una subasta tuya o de otro personaje de tu cuenta.",
    HOUSE_NOT_AVAILABLE: "Tu personaje no puede usar esa casa de subastas.",
    CHARACTER_NOT_OWNED: "El personaje ya no pertenece a tu cuenta.",
    ACCOUNT_NOT_ALLOWED: "Tu cuenta no puede usar la Casa de Subastas desde el launcher en este momento.",
    AUCTION_BUSY: "Otra operación sobre la subasta sigue en curso. Actualiza el estado.",
    RETRY_EXHAUSTED: "No se pudo confirmar la operación tras varios intentos; no se cobró.",
  };
  return (operation.errorCode && messages[operation.errorCode]) || operation.errorMessage || "La operación fue rechazada sin completarse.";
}

/** Panel de puja/compra para una subasta. La API solo encola; el mundo confirma. */
export function MarketTradePanel({ apiUrl, token, character, auction, onCompleted, onClose }: MarketTradePanelProps) {
  const storageKey = `forja.market.pending.${character.guid}.${auction.id}`;
  const [mode, setMode] = useState<TradeMode>("bid");
  const [goldInput, setGoldInput] = useState(() => copperToGoldInput(minimumOffer(auction)));
  const [status, setStatus] = useState<MarketStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const [operation, setOperation] = useState<MarketOperation | null>(null);
  const [pending, setPending] = useState<PendingIntent | null>(() => {
    try {
      const value = JSON.parse(localStorage.getItem(storageKey) || "null") as PendingIntent | null;
      return value && typeof value.key === "string" ? value : null;
    } catch {
      return null;
    }
  });
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [polling, setPolling] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pollPaused, setPollPaused] = useState(false);
  const pollFailuresRef = useRef(0);

  const savePending = useCallback((value: PendingIntent | null) => {
    setPending(value);
    if (value) localStorage.setItem(storageKey, JSON.stringify(value));
    else localStorage.removeItem(storageKey);
  }, [storageKey]);

  const loadStatus = useCallback(async () => {
    setStatusLoading(true);
    setStatusError(null);
    try {
      setStatus(await getMarketStatus(apiUrl, token));
    } catch (loadError) {
      setStatusError(errorMessage(loadError));
    } finally {
      setStatusLoading(false);
    }
  }, [apiUrl, token]);

  useEffect(() => { void loadStatus(); }, [loadStatus]);

  // Recuperar tras recargar el panel: el identificador de operación permite
  // consultar el recibo sin volver a enviar nada.
  useEffect(() => {
    if (!pending?.operationId) return;
    let active = true;
    setPolling(true);
    void getMarketOperation(apiUrl, token, pending.operationId)
      .then((next) => { if (active) setOperation(next); })
      .catch((readError) => { if (active) setError(`No se pudo consultar la operación #${pending.operationId}: ${errorMessage(readError)}`); })
      .finally(() => { if (active) setPolling(false); });
    return () => { active = false; };
  }, [apiUrl, token, pending?.operationId, reloadTick]);

  useEffect(() => {
    if (!operation || TERMINAL.has(operation.status) || !pending?.operationId || pollPaused) return;
    let active = true;
    let timer: number | undefined;
    const operationId = pending.operationId;
    const tick = () => {
      setPolling(true);
      void getMarketOperation(apiUrl, token, operationId)
        .then((next) => {
          if (!active) return;
          pollFailuresRef.current = 0;
          setOperation(next);
          if (!TERMINAL.has(next.status)) timer = window.setTimeout(tick, 1000);
        })
        .catch((readError) => {
          if (!active) return;
          pollFailuresRef.current += 1;
          if (pollFailuresRef.current >= MAX_POLL_FAILURES) {
            // Tras varios fallos se pausa el sondeo y se ofrece un reintento manual (no deja el panel bloqueado sin salida).
            setPollPaused(true);
            setError(`No se pudo consultar la operación #${operationId}: ${errorMessage(readError)}. Pulsa «Reintentar consulta» para continuar.`);
            return;
          }
          const delay = Math.min(1500 * 2 ** (pollFailuresRef.current - 1), 8000);
          setError(`Sigue pendiente; no se pudo actualizar: ${errorMessage(readError)}. Reintentando en ${Math.round(delay / 1000)} s…`);
          timer = window.setTimeout(tick, delay);
        })
        .finally(() => { if (active) setPolling(false); });
    };
    timer = window.setTimeout(tick, 1000);
    return () => { active = false; if (timer !== undefined) window.clearTimeout(timer); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiUrl, token, operation?.id, operation?.status, pending?.operationId, pollPaused, reloadTick]);

  useEffect(() => {
    if (!operation || TERMINAL.has(operation.status)) return;
    setError(null);
  }, [operation]);

  useEffect(() => {
    if (!operation || !TERMINAL.has(operation.status)) return;
    // Un intento fallido o cancelado ya no debe recuperarse al reabrir el panel.
    savePending(null);
    if (operation.status === "completed") {
      setNotice(`Operación #${operation.id} completada: ${formatMoney(operation.resultBidCopper ?? operation.amountCopper)}.`);
      onCompleted();
    }
  // El callback del padre puede cambiar de identidad; solo reaccionar al estado.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [operation?.status, operation?.id]);

  const wantsBuyout = mode === "buyout";
  const amountCopper = wantsBuyout ? auction.buyoutPrice : goldInputToCopper(goldInput);
  const minimum = minimumOffer(auction);
  const minError = amountCopper === null
    ? "Escribe un importe en oro con hasta cuatro decimales (1 oro = 10.000 cobre)."
    : amountCopper <= 0
      ? "El importe debe ser mayor que cero."
      : wantsBuyout && amountCopper !== auction.buyoutPrice
        ? "La compra inmediata debe pagar exactamente el precio indicado."
        : !wantsBuyout && amountCopper < minimum
          ? `La oferta mínima es ${formatMoney(minimum)}.`
          : !wantsBuyout && auction.buyoutPrice > 0 && amountCopper >= auction.buyoutPrice
            ? `Para pagar ${formatMoney(auction.buyoutPrice)} usa «Comprar ya».`
            : null;
  const signature = `${mode}:${auction.id}:${amountCopper ?? "invalid"}:${auction.currentBid}:${auction.buyoutPrice}`;
  const activeOperation = operation !== null && !TERMINAL.has(operation.status);
  const locked = submitting || polling || activeOperation || confirming;
  const canInteract = Boolean(status?.canTrade) && !character.online;

  async function submitOrder() {
    if (!status?.canTrade || amountCopper === null || minError) return;
    setError(null);
    setNotice(null);
    const intent: PendingIntent = pending?.signature === signature && pending.key
      ? pending
      : { key: newKey(), signature, storedAt: Date.now() };
    savePending(intent);
    setSubmitting(true);
    try {
      const created = await submitMarketOrder(apiUrl, token, auction.id, mode, {
        characterGuid: character.guid,
        amountCopper,
        expectedCurrentBid: auction.currentBid,
        expectedBuyout: auction.buyoutPrice,
        idempotencyKey: intent.key,
      });
      savePending({ ...intent, operationId: created.id });
      pollFailuresRef.current = 0;
      setPollPaused(false);
      setOperation(created);
      setNotice(`Operación #${created.id} registrada con ${formatMoney(amountCopper)}.`);
    } catch (submitError) {
      // La clave se conserva: si la red falló después de encolar, el reintento
      // idéntico recupera el mismo recibo en lugar de crear otro cargo.
      setError(`${errorMessage(submitError)} La clave de este intento se conserva para reintentar sin duplicarlo.`);
    } finally {
      setSubmitting(false);
      setConfirming(false);
    }
  }

  function changeMode(next: TradeMode) {
    if (locked) return;
    setMode(next);
    setError(null);
    if (next === "bid") setGoldInput(copperToGoldInput(minimumOffer(auction)));
  }

  function resetIntent() {
    if (locked) return;
    savePending(null);
    setOperation(null);
    setError(null);
    setNotice(null);
    setPollPaused(false);
    pollFailuresRef.current = 0;
  }

  return (
    <section className="market-trade-panel" aria-label={`Operar sobre ${auction.name}`}>
      <header className="market-trade-head">
        <div>
          <p className="market-trade-kicker">Casa de Subastas · {auction.mine ? "Subasta propia" : "Personaje desconectado"}</p>
          <h3>{auction.name}</h3>
          <p className="market-trade-summary">
            Puja actual <strong>{formatMoney(auction.currentBid)}</strong> · Compra inmediata <strong>{auction.buyoutPrice > 0 ? formatMoney(auction.buyoutPrice) : "no disponible"}</strong> · Tu oro <strong>{formatMoney(character.money)}</strong>
          </p>
        </div>
        <Button variant="quiet" disabled={locked} onClick={onClose}>Cerrar</Button>
      </header>

      {statusError && (
        <div className="market-trade-alert" role="alert"><AlertTriangle size={16} aria-hidden="true" /><span>{statusError}</span><Button variant="quiet" icon={<RefreshCw size={14} aria-hidden="true" />} loading={statusLoading} onClick={() => void loadStatus()}>Reintentar</Button></div>
      )}
      {!status && statusLoading && <p className="market-trade-state"><LoaderCircle size={16} className="spin" aria-hidden="true" /> Consultando si tu cuenta puede operar…</p>}
      {status && !status.canTrade && (
        <div className="market-trade-alert" role="status"><AlertTriangle size={16} aria-hidden="true" /><span>Las operaciones desde el launcher no están disponibles temporalmente. Puedes seguir usando la Casa de Subastas dentro del juego.</span></div>
      )}
      {status?.canTrade && character.online && (
        <div className="market-trade-alert" role="alert"><AlertTriangle size={16} aria-hidden="true" /><span>Cierra el juego con <strong>{character.name}</strong> para pujar o comprar desde el launcher.</span></div>
      )}
      {status?.canTrade && auction.mine && (
        <div className="market-trade-alert" role="status"><AlertTriangle size={16} aria-hidden="true" /><span>No puedes pujar ni comprar una subasta publicada por tu personaje.</span></div>
      )}

      {notice && <div className="market-trade-notice" role="status"><Check size={16} aria-hidden="true" /><span>{notice}</span></div>}

      {operation && (
        <div className={`market-operation market-operation-${operation.status}`} role="status" aria-live="polite">
          <div><strong>Operación #{operation.id}</strong><span>{operation.action === "buyout" ? "Compra inmediata" : "Puja"} · {formatMoney(operation.amountCopper)}</span></div>
          <b>{statusLabel(operation)}{!TERMINAL.has(operation.status) && <LoaderCircle size={14} className="spin" aria-hidden="true" />}</b>
          {operation.status === "failed" && <p>{failureLabel(operation)}{operation.attempts > 1 ? ` (intentos: ${operation.attempts})` : ""}</p>}
          {TERMINAL.has(operation.status) && (
            <Button variant="quiet" disabled={polling} onClick={resetIntent}>{operation.status === "completed" ? "Preparar otra operación" : "Descartar y reintentar"}</Button>
          )}
        </div>
      )}
      {error && <div className="market-trade-alert" role="alert"><AlertTriangle size={16} aria-hidden="true" /><span>{error}</span></div>}
      {pollPaused && pending?.operationId && (
        <div className="market-trade-alert" role="alert">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>La operación #{pending.operationId} sigue en curso, pero no se pudo confirmar su estado.</span>
          <Button variant="quiet" icon={<RefreshCw size={14} aria-hidden="true" />} onClick={() => { pollFailuresRef.current = 0; setPollPaused(false); setError(null); setReloadTick((value) => value + 1); }}>Reintentar consulta</Button>
        </div>
      )}

      {status?.canTrade && !auction.mine && !character.online && !operation && (
        <div className="market-trade-form">
          <div className="market-trade-modes" role="group" aria-label="Tipo de operación">
            <button type="button" className={mode === "bid" ? "active" : ""} aria-pressed={mode === "bid"} disabled={locked} onClick={() => changeMode("bid")}>Pujar</button>
            <button type="button" className={mode === "buyout" ? "active" : ""} aria-pressed={mode === "buyout"} disabled={locked || auction.buyoutPrice <= 0} onClick={() => changeMode("buyout")}>Comprar ya</button>
          </div>
          {mode === "bid" ? (
            <>
              <label htmlFor="market-gold-input">Oferta en oro</label>
              <div className="market-gold-row">
                <span aria-hidden="true"><Coins size={16} /></span>
                <input id="market-gold-input" value={goldInput} onChange={(event) => { setGoldInput(event.target.value); setError(null); }} inputMode="decimal" autoComplete="off" disabled={locked} aria-invalid={Boolean(minError)} aria-describedby="market-gold-help" />
                <button type="button" disabled={locked} onClick={() => setGoldInput(copperToGoldInput(minimum))}>Oferta mínima</button>
              </div>
              <p id="market-gold-help" className="market-trade-help">Mínimo {formatMoney(minimum)}. Se cobrará al confirmar; si te superan, el reembolso llegará por correo del juego.</p>
            </>
          ) : (
            <p className="market-trade-help">Se cobrará <strong>{formatMoney(auction.buyoutPrice)}</strong>, {auction.buyoutPrice >= auction.currentBid && auction.currentBid > auction.startBid ? "descontando tu puja activa" : "íntegro"} al confirmar. El objeto llegará por correo del juego.</p>
          )}
          {minError && <p className="market-trade-error" role="status">{minError}</p>}
          <Button variant="primary" className="market-trade-submit" disabled={Boolean(minError) || submitting} loading={submitting} onClick={() => setConfirming(true)}>
            {mode === "buyout" ? `Comprar por ${formatMoney(auction.buyoutPrice)}` : "Revisar y pujar"}
          </Button>
        </div>
      )}
      {pending && !operation && (
        <div className="market-trade-recovery" role="status">
          <span>Tienes una operación pendiente de confirmar en este dispositivo desde el {new Date(pending.storedAt).toLocaleString("es")}. Puedes consultar su estado sin volver a enviarla.</span>
          {pending.operationId && <Button variant="quiet" loading={polling} onClick={() => { setError(null); setReloadTick((value) => value + 1); }}>Consultar estado</Button>}
          <Button variant="quiet" disabled={locked} onClick={resetIntent}>Descartar intento</Button>
        </div>
      )}
      {pending?.operationId && polling && <p className="market-trade-state"><LoaderCircle size={15} className="spin" aria-hidden="true" /> Consultando operación #{pending.operationId}…</p>}

      <ConfirmDialog
        open={confirming}
        eyebrow="Casa de Subastas"
        title={wantsBuyout ? "Confirmar compra inmediata" : "Confirmar puja"}
        confirmLabel={wantsBuyout ? "Comprar ahora" : "Enviar puja"}
        cancelLabel="Volver"
        tone="gold"
        icon={<Coins size={22} aria-hidden="true" />}
        busy={submitting}
        confirmDisabled={Boolean(minError) || !canInteract}
        error={error}
        onCancel={() => { if (!submitting) setConfirming(false); }}
        onConfirm={() => void submitOrder()}
      >
        <p>Operación con <strong>{character.name}</strong> sobre <strong>{auction.name}</strong>.</p>
        <div className="confirm-summary">
          <div className="confirm-summary-line"><span>Acción</span><strong>{wantsBuyout ? "Compra inmediata" : "Puja"}</strong></div>
          <div className="confirm-summary-line"><span>Importe a cobrar</span><strong>{amountCopper === null ? "—" : formatMoney(amountCopper)}</strong></div>
        </div>
        <p className="confirm-note">El personaje debe permanecer desconectado. Si la subasta cambió o falta oro, no se realiza ningún cargo.</p>
      </ConfirmDialog>
    </section>
  );
}
