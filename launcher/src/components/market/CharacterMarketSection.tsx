import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Check, Coins, LoaderCircle, RefreshCw, ShieldAlert, UserRound } from "lucide-react";
import type { CharacterMarketListing, CharacterMarketOperation, CharacterMarketSeller, CharacterMarketStatus, FocWallet } from "../../types";
import {
  buyCharacterMarketListing,
  cancelCharacterMarketListing,
  createCharacterMarketListing,
  getCharacterMarketListings,
  getCharacterMarketOperation,
  getCharacterMarketSellers,
  getCharacterMarketStatus,
} from "../../api";
import { errorMessage, focCentiToInput, focInputToCenti, formatFoc } from "../../utils/format";
import { Panel } from "../ui/Panel";
import { Button } from "../ui/Button";
import { SectionIntro } from "../ui/SectionIntro";
import { ConfirmDialog } from "../ui/ConfirmDialog";

interface CharacterMarketSectionProps {
  apiUrl: string;
  token: string;
  accountId: number;
  focWallet: FocWallet | null;
  onRefreshCharacters: () => Promise<void> | void;
}

type MarketAction = "create" | "cancel" | "buy";

interface PendingIntent {
  key: string;
  signature: string;
  action: MarketAction;
  characterGuid: number;
  listingId?: number;
  priceFocCenti: number;
  description: string;
  storedAt: number;
  operationId?: number;
}

type ConfirmState =
  | { kind: "sell"; seller: CharacterMarketSeller; priceCenti: number; rawPrice: string }
  | { kind: "buy"; listing: CharacterMarketListing }
  | { kind: "cancel"; listing: CharacterMarketListing };

const TERMINAL = new Set(["completed", "failed"]);

function newKey(): string {
  const random = typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return `launcher-char-${random}`.slice(0, 128);
}

function foc(centi: number): string {
  return `${formatFoc(centi / 100, 2)} FOC`;
}

function operationLabel(operation: CharacterMarketOperation): string {
  if (operation.status === "completed") return "Operación completada";
  if (operation.status === "failed") return "Operación rechazada";
  return "Operación en curso";
}

/** Mercado de personajes: el launcher solo encola; el mundo confirma cada cambio de propiedad y FOC. */
export function CharacterMarketSection({ apiUrl, token, accountId, focWallet, onRefreshCharacters }: CharacterMarketSectionProps) {
  const storageKey = `forja.characterMarket.pending.${accountId}`;
  const [status, setStatus] = useState<CharacterMarketStatus | null>(null);
  const [sellers, setSellers] = useState<CharacterMarketSeller[]>([]);
  const [listings, setListings] = useState<CharacterMarketListing[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [sending, setSending] = useState(false);
  const [polling, setPolling] = useState(false);
  const [operation, setOperation] = useState<CharacterMarketOperation | null>(null);
  const [pending, setPending] = useState<PendingIntent | null>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) || "null") as PendingIntent | null;
      return saved && typeof saved.key === "string" && typeof saved.signature === "string" ? saved : null;
    } catch {
      return null;
    }
  });
  const refreshDoneRef = useRef<number | null>(null);

  const savePending = useCallback((value: PendingIntent | null) => {
    setPending(value);
    if (value) localStorage.setItem(storageKey, JSON.stringify(value));
    else localStorage.removeItem(storageKey);
  }, [storageKey]);

  const reload = useCallback(async () => {
    setError(null);
    try {
      const [nextStatus, nextSellers, nextListings] = await Promise.all([
        getCharacterMarketStatus(apiUrl, token),
        getCharacterMarketSellers(apiUrl, token),
        getCharacterMarketListings(apiUrl, token),
      ]);
      setStatus(nextStatus);
      setSellers(nextSellers);
      setListings(nextListings);
    } catch (loadError) {
      setError(errorMessage(loadError));
    } finally {
      setLoading(false);
    }
  }, [apiUrl, token]);

  useEffect(() => { void reload(); }, [reload]);

  useEffect(() => {
    const operationId = pending?.operationId;
    if (!operationId || (operation && TERMINAL.has(operation.status))) return;
    let active = true;
    let timer: number | undefined;
    const tick = async () => {
      setPolling(true);
      try {
        const next = await getCharacterMarketOperation(apiUrl, token, operationId);
        if (!active) return;
        setOperation(next);
        if (!TERMINAL.has(next.status)) timer = window.setTimeout(() => void tick(), 1000);
      } catch (readError) {
        if (!active) return;
        setError(`No se pudo consultar la operación #${operationId}: ${errorMessage(readError)}. No la repitas; se volverá a consultar.`);
        timer = window.setTimeout(() => void tick(), 2000);
      } finally {
        if (active) setPolling(false);
      }
    };
    void tick();
    return () => {
      active = false;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [apiUrl, token, pending?.operationId, operation?.status]);

  useEffect(() => {
    if (operation?.status !== "completed" || refreshDoneRef.current === operation.id) return;
    refreshDoneRef.current = operation.id;
    setNotice(operation.resultMessage || "Operación completada.");
    window.dispatchEvent(new Event("forja:foc-updated"));
    void Promise.resolve(onRefreshCharacters());
    void reload();
  }, [operation, onRefreshCharacters, reload]);

  const activeOperation = operation !== null && !TERMINAL.has(operation.status);
  const busy = sending || polling || activeOperation;
  const unresolved = Boolean(pending && !pending.operationId);
  const blocked = busy || unresolved;
  const canTrade = Boolean(status?.canTrade);
  const suggestedPrice = useMemo(() => focCentiToInput(status?.minPriceFocCenti ?? 100), [status?.minPriceFocCenti]);
  const ownActive = listings.filter((listing) => listing.mine);

  function openSell(seller: CharacterMarketSeller) {
    if (blocked) return;
    setNotice(null); setError(null); setAcknowledged(false);
    setConfirm({ kind: "sell", seller, rawPrice: suggestedPrice, priceCenti: focInputToCenti(suggestedPrice) ?? 0 });
  }

  function makeIntent(action: MarketAction, signature: string, fields: Omit<PendingIntent, "key" | "signature" | "storedAt">): PendingIntent {
    if (pending?.signature === signature && !pending.operationId) return pending;
    return { key: newKey(), signature, storedAt: Date.now(), ...fields, action };
  }

  async function dispatch(intent: PendingIntent) {
    if (busy) return;
    savePending(intent);
    setSending(true); setError(null); setNotice(null);
    try {
      const created = intent.action === "create"
        ? await createCharacterMarketListing(apiUrl, token, intent.characterGuid, intent.priceFocCenti, intent.key)
        : intent.action === "cancel"
          ? await cancelCharacterMarketListing(apiUrl, token, intent.listingId!, intent.key)
          : await buyCharacterMarketListing(apiUrl, token, intent.listingId!, intent.priceFocCenti, intent.key);
      setOperation(created);
      savePending({ ...intent, operationId: created.id });
      setConfirm(null);
      setAcknowledged(false);
    } catch (submitError) {
      setConfirm(null);
      setError(`${errorMessage(submitError)} No se recibió un recibo; puedes reintentar la misma operación sin crear otra.`);
    } finally {
      setSending(false);
    }
  }

  function confirmDialog() {
    if (!confirm) return;
    if (confirm.kind === "sell") {
      const intent = makeIntent("create", `create:${confirm.seller.guid}:${confirm.priceCenti}`, {
        action: "create", characterGuid: confirm.seller.guid, priceFocCenti: confirm.priceCenti, description: `Publicar a ${confirm.seller.name}`,
      });
      void dispatch(intent);
    } else if (confirm.kind === "cancel") {
      const intent = makeIntent("cancel", `cancel:${confirm.listing.id}`, {
        action: "cancel", characterGuid: confirm.listing.characterGuid, listingId: confirm.listing.id, priceFocCenti: confirm.listing.priceFocCenti, description: `Cancelar publicación de ${confirm.listing.characterName}`,
      });
      void dispatch(intent);
    } else {
      const { listing } = confirm;
      const intent = makeIntent("buy", `buy:${listing.id}:${listing.priceFocCenti}`, {
        action: "buy", characterGuid: listing.characterGuid, listingId: listing.id, priceFocCenti: listing.priceFocCenti, description: `Comprar a ${listing.characterName}`,
      });
      void dispatch(intent);
    }
  }

  const priceValid = confirm?.kind === "sell" && status
    ? confirm.priceCenti >= status.minPriceFocCenti && confirm.priceCenti <= status.maxPriceFocCenti
    : false;
  const confirmTitle = confirm?.kind === "sell" ? `Publicar a ${confirm.seller.name}` : confirm?.kind === "cancel" ? "Cancelar publicación" : confirm ? `Comprar a ${confirm.listing.characterName}` : "";
  const confirmLabel = confirm?.kind === "sell" ? "Publicar personaje" : confirm?.kind === "cancel" ? "Cancelar publicación" : confirm ? `Comprar por ${foc(confirm.listing.priceFocCenti)}` : "";
  const confirmAllowed = confirm?.kind === "sell" ? priceValid && acknowledged : confirm?.kind === "buy" ? acknowledged : true;

  return (
    <div className="section-stack character-market">
      <SectionIntro
        eyebrow="Mercado del reino"
        title="Personajes"
        description="Vende o compra un personaje completo con FOC. La propiedad y el saldo se mueven juntos: si una comprobación falla, no se cobra ni cambia el dueño."
      />

      {status && !status.canTrade && (
        <Panel className="character-market-closed">
          <AlertTriangle size={20} aria-hidden="true" />
          <div><strong>Mercado cerrado temporalmente</strong><p>No se pueden publicar ni comprar personajes ahora. Puedes cancelar tus publicaciones activas para recuperar tu personaje.</p></div>
        </Panel>
      )}

      {error && (
        <div className="form-error" role="alert">
          <AlertTriangle size={17} aria-hidden="true" /><span>{error} <button type="button" className="inline-retry" onClick={() => void reload()}>Actualizar</button></span>
        </div>
      )}
      {notice && <div className="form-notice" role="status"><Check size={17} aria-hidden="true" /><span>{notice}</span></div>}

      {pending && (
        <Panel className="character-market-operation" aria-live="polite">
          <div className="character-market-operation-copy">
            <span className="panel-icon">{operation?.status === "completed" ? <Check size={19} aria-hidden="true" /> : operation?.status === "failed" ? <AlertTriangle size={19} aria-hidden="true" /> : <LoaderCircle size={19} className="spin" aria-hidden="true" />}</span>
            <div>
              <p className="eyebrow">{operation ? operationLabel(operation) : "Confirmación pendiente"}</p>
              <h3>{pending.description}</h3>
              {operation?.resultMessage && <p>{operation.resultMessage}</p>}
              {!pending.operationId && <p>No se recibió recibo del servidor. Reintentar conserva la misma clave y no duplica la operación.</p>}
              {pending.operationId && <p className="small-muted">Recibo #{pending.operationId}{polling ? " · consultando…" : ""}</p>}
            </div>
          </div>
          <div className="panel-actions">
            {!pending.operationId && !busy && <Button variant="primary" onClick={() => void dispatch(pending)}>Reintentar</Button>}
            {(!pending.operationId || operation?.status === "completed" || operation?.status === "failed") && !busy && (
              <Button variant="quiet" onClick={() => { savePending(null); setOperation(null); setNotice(null); setError(null); }}>Descartar recibo</Button>
            )}
          </div>
        </Panel>
      )}

      {loading && !status ? (
        <div className="inline-state"><LoaderCircle size={18} className="spin" aria-hidden="true" /> Consultando el mercado de personajes…</div>
      ) : status && (
        <>
          <div className="character-market-summary">
            <span><strong>Saldo FOC disponible:</strong> {focWallet ? `${formatFoc(Math.max(0, focWallet.balance - focWallet.reserved), 2)} FOC` : "consultando…"}</span>
            <span><strong>Comisión de venta:</strong> {status.commissionBps === 0 ? "sin comisión" : `${(status.commissionBps / 100).toLocaleString("es")} %`}</span>
            <span><strong>Publicación:</strong> desde nivel {status.minLevel} · {foc(status.minPriceFocCenti)} a {foc(status.maxPriceFocCenti)}</span>
          </div>

          <Panel className="character-market-listings">
            <div className="panel-heading">
              <div><p className="eyebrow">En venta ahora</p><h3>Casa de personajes</h3></div>
              <Button variant="icon" icon={<RefreshCw size={17} className={loading ? "spin" : ""} aria-hidden="true" />} onClick={() => void reload()} disabled={loading || busy} title="Actualizar personajes" aria-label="Actualizar personajes en venta" />
            </div>
            {listings.length === 0 ? (
              <p className="small-muted">No hay personajes publicados en este momento.</p>
            ) : (
              <div className="character-market-grid">
                {listings.map((listing) => (
                  <article key={listing.id} className={`character-market-card${listing.mine ? " mine" : ""}`}>
                    <div className="character-market-card-head">
                      <span className="character-market-emblem"><UserRound size={22} aria-hidden="true" /></span>
                      <div><h4>{listing.characterName}</h4><p>Nivel {listing.characterLevel} · {listing.mine ? "Tu publicación" : "Personaje verificado"}</p></div>
                    </div>
                    <div className="character-market-price"><Coins size={18} aria-hidden="true" /><strong>{foc(listing.priceFocCenti)}</strong></div>
                    {!listing.mine && listing.commissionBps > 0 && <p className="small-muted">El vendedor recibe {foc(listing.sellerNetFocCenti)} y la comisión es {foc(listing.feeFocCenti)}.</p>}
                    {listing.mine
                      ? <Button variant="quiet" disabled={blocked} onClick={() => { setNotice(null); setError(null); setAcknowledged(false); setConfirm({ kind: "cancel", listing }); }}>Cancelar publicación</Button>
                      : <Button variant="primary" disabled={!canTrade || blocked} onClick={() => { setNotice(null); setError(null); setAcknowledged(false); setConfirm({ kind: "buy", listing }); }}>{canTrade ? "Comprar personaje" : "Compras no disponibles"}</Button>}
                  </article>
                ))}
              </div>
            )}
          </Panel>

          <Panel className="character-market-sellers">
            <div className="panel-heading">
              <div><p className="eyebrow">Tu cuenta</p><h3>Poner un personaje en venta</h3></div>
              <span className="panel-icon"><Coins size={19} aria-hidden="true" /></span>
            </div>
            <p className="small-muted">Al publicar, el personaje sale de tu cuenta y queda retenido hasta que se venda o canceles. Viajan el personaje y su progreso individual; la cartera FOC, las credenciales y los bienes de cuenta no se transfieren.</p>
            {sellers.length === 0 ? (
              <p className="small-muted">No quedan personajes disponibles en tu cuenta para vender.</p>
            ) : (
              <div className="character-market-seller-list">
                {sellers.map((seller) => (
                  <div key={seller.guid} className="character-market-seller-row">
                    <div><strong>{seller.name}</strong><span>Nivel {seller.level} · {seller.eligible ? "Listo para publicar" : seller.blocker}</span></div>
                    <Button variant="quiet" disabled={!canTrade || blocked || !seller.eligible} onClick={() => openSell(seller)}>{seller.eligible ? "Vender personaje" : "No disponible"}</Button>
                  </div>
                ))}
              </div>
            )}
            {ownActive.length > 0 && <p className="small-muted">Tienes {ownActive.length} {ownActive.length === 1 ? "publicación activa" : "publicaciones activas"}. Puedes cancelarlas desde la lista superior.</p>}
          </Panel>
        </>
      )}

      <ConfirmDialog
        open={Boolean(confirm)}
        title={confirmTitle}
        eyebrow="Mercado de personajes"
        icon={confirm?.kind === "sell" || confirm?.kind === "buy" ? <ShieldAlert size={23} aria-hidden="true" /> : <Coins size={23} aria-hidden="true" />}
        tone={confirm?.kind === "sell" || confirm?.kind === "buy" ? "gold" : "default"}
        confirmLabel={confirmLabel}
        cancelLabel="Volver"
        busy={sending}
        confirmDisabled={!confirmAllowed}
        onCancel={() => { if (!sending) { setConfirm(null); setAcknowledged(false); } }}
        onConfirm={confirmDialog}
      >
        {confirm?.kind === "sell" && status && (
          <>
            <p><strong>{confirm.seller.name}</strong> dejará de estar disponible en tu cuenta en cuanto confirmes. Recibirás <strong>{foc(Math.floor(confirm.priceCenti * (10000 - status.commissionBps) / 10000))}</strong> si otro jugador lo compra.</p>
            <label className="character-market-price-input">
              <span>Precio de venta en FOC</span>
              <input value={confirm.rawPrice} onChange={(event) => { const raw = event.target.value; setConfirm({ ...confirm, rawPrice: raw, priceCenti: focInputToCenti(raw) ?? 0 }); }} inputMode="decimal" placeholder="0.00" aria-label="Precio de venta en FOC" autoFocus />
              <small>Entre {foc(status.minPriceFocCenti)} y {foc(status.maxPriceFocCenti)}. Hasta dos decimales.</small>
              {confirm.rawPrice.trim() !== "" && !priceValid && <small className="character-market-invalid">El precio no está dentro de los límites permitidos.</small>}
            </label>
            <label className="character-market-ack"><input type="checkbox" checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} /><span>Entiendo que el personaje sale de mi cuenta al publicarlo y que la venta, si ocurre, es definitiva.</span></label>
          </>
        )}
        {confirm?.kind === "buy" && (
          <>
            <p>Se cobrarán <strong>{foc(confirm.listing.priceFocCenti)}</strong> de tu cartera FOC y <strong>{confirm.listing.characterName}</strong> pasará a tu cuenta. El vendedor recibe {foc(confirm.listing.sellerNetFocCenti)}{confirm.listing.commissionBps > 0 ? `; la comisión es ${foc(confirm.listing.feeFocCenti)}` : " sin comisión"}.</p>
            <p>El personaje debe estar desconectado durante la compra. Recibes su progreso individual e inventario; no se transfieren tu cartera, credenciales ni bienes de cuenta. La compra no se puede deshacer desde el launcher.</p>
            <label className="character-market-ack"><input type="checkbox" checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} /><span>He comprobado el personaje y el precio, y acepto que la compra es definitiva.</span></label>
          </>
        )}
        {confirm?.kind === "cancel" && (
          <p>La publicación de <strong>{confirm.listing.characterName}</strong> dejará de estar en venta y el personaje volverá a tu cuenta. No se mueve FOC. Si una compra ya está en curso, el mundo decidirá qué operación llegó primero.</p>
        )}
      </ConfirmDialog>
    </div>
  );
}
