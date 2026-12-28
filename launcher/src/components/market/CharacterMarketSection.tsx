import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useSheetDialog } from "../../hooks/useSheetDialog";
import { AlertTriangle, Check, Coins, LoaderCircle, RefreshCw, ShieldAlert } from "lucide-react";
import type { AssetManager } from "@roboto_/wotlk-viewer-core";
import type {
  CharacterMarketAppearance,
  CharacterMarketAppearanceItem,
  CharacterMarketListing,
  CharacterMarketOperation,
  CharacterMarketSeller,
  CharacterMarketStatus,
  FocWallet,
} from "../../types";
import {
  buyCharacterMarketListing,
  cancelCharacterMarketListing,
  createCharacterMarketListing,
  getCharacterMarketAppearance,
  getCharacterMarketListings,
  getCharacterMarketOperation,
  getCharacterMarketSellers,
  getCharacterMarketStatus,
} from "../../api";
import { errorMessage, focCentiToInput, focInputToCenti, formatFoc } from "../../utils/format";
import { equipmentSlotName, classColor, className, raceName } from "../../utils/wow";
import { toViewerAppearance } from "../../utils/characterAppearance";
import { portraitKey, useCachedImage } from "../../utils/portraitCache";
import { Panel } from "../ui/Panel";
import { Button } from "../ui/Button";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { MedievalIcon } from "../ui/MedievalIcon";
import { CharacterMarketStudio, CharacterViewer3D, type CharacterPortraitJob } from "./CharacterMarketStudio";

interface CharacterMarketSectionProps {
  apiUrl: string;
  token: string;
  accountId: number;
  focWallet: FocWallet | null;
  onRefreshCharacters: () => Promise<void> | void;
  iconBase?: string | null;
  thumbScope?: string | null;
  viewerAssets?: AssetManager | null;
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

type AppearanceEntry =
  | { status: "loading" }
  | { status: "ready"; data: CharacterMarketAppearance }
  | { status: "error" };

const TERMINAL = new Set(["completed", "failed"]);
const CARD_GEAR_LIMIT = 6;
const MAX_OPERATION_POLL_FAILURES = 6;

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

function itemIconUrl(item: CharacterMarketAppearanceItem, iconBase?: string | null): string | null {
  if (!iconBase) return null;
  const iconName = item.iconName?.toLowerCase().replace(/[^a-z0-9_]/g, "") || null;
  if (iconName) return `${iconBase}/icons/${encodeURIComponent(iconName)}.png`;
  if (item.displayId && item.displayId > 0) return `${iconBase}/icons/display/${item.displayId}.png`;
  return null;
}

function GearIcon({ item, iconBase, size = 30 }: { item: CharacterMarketAppearanceItem; iconBase?: string | null; size?: number }) {
  const [failed, setFailed] = useState(false);
  const url = !failed ? itemIconUrl(item, iconBase) : null;
  return (
    <span
      className={`cm-gear-icon quality-${item.quality}`}
      style={{ width: size, height: size }}
      title={`${item.name} · ${equipmentSlotName(item.slot)}`}
    >
      {url ? <img src={url} alt="" loading="lazy" onError={() => setFailed(true)} /> : (
        <MedievalIcon name="crossed-swords" size={Math.round(size * 0.56)} />
      )}
    </span>
  );
}

interface CharacterListingCardProps {
  listing: CharacterMarketListing;
  appearance?: CharacterMarketAppearance;
  appearanceStatus: "loading" | "ready" | "error";
  thumbKey: string | null;
  iconBase?: string | null;
  selected: boolean;
  onSelect: () => void;
}

function CharacterListingCard({ listing, appearance, appearanceStatus, thumbKey, iconBase, selected, onSelect }: CharacterListingCardProps) {
  const thumbUrl = useCachedImage(thumbKey);
  const items = appearance?.items ?? [];
  const visibleGear = items.slice(0, CARD_GEAR_LIMIT);
  const classes = [
    "cm-card",
    listing.mine ? "mine" : "",
    selected ? "selected" : "",
    thumbUrl ? "has-portrait" : "",
  ].filter(Boolean).join(" ");
  return (
    <button
      type="button"
      className={classes}
      style={{ "--class-color": classColor(listing.class) } as CSSProperties}
      onClick={onSelect}
      aria-pressed={selected}
    >
      <span className="cm-card-stage">
        <span className="cm-card-glow" aria-hidden="true" />
        {thumbUrl ? (
          <img className="cm-card-portrait" src={thumbUrl} alt="" draggable={false} />
        ) : (
          <span className="cm-card-placeholder" aria-hidden="true"><MedievalIcon name="crested-helmet" size={68} /></span>
        )}
        <span className="cm-card-level" aria-label={`Nivel ${listing.characterLevel}`}>Nv. {listing.characterLevel}</span>
        {listing.mine && <span className="cm-card-tag">Tu publicación</span>}
        {appearanceStatus === "loading" && !thumbUrl && (
          <span className="cm-card-loading"><LoaderCircle size={13} className="spin" aria-hidden="true" /> Cargando modelo…</span>
        )}
      </span>
      <span className="cm-card-body">
        <span className="cm-card-identity">
          <span className="cm-card-name">{listing.characterName}</span>
          <span className="cm-card-meta">{raceName(listing.race)} · {className(listing.class)}</span>
        </span>
        <span className="cm-card-gear" aria-label={items.length > 0 ? `Equipo puesto: ${items.map((item) => item.name).join(", ")}` : undefined}>
          {visibleGear.length > 0 ? (
            <>
              {visibleGear.map((item) => <GearIcon key={`${item.slot}-${item.itemEntry}`} item={item} iconBase={iconBase} size={28} />)}
              {items.length > visibleGear.length && <span className="cm-card-gear-more">+{items.length - visibleGear.length}</span>}
            </>
          ) : (
            <span className="cm-card-gear-empty">
              {appearanceStatus === "loading" ? "Consultando equipo…" : appearance ? "Sin equipo puesto" : "Equipo no disponible"}
            </span>
          )}
        </span>
        <span className="cm-card-foot">
          <span className="cm-card-price"><Coins size={16} aria-hidden="true" /><strong>{foc(listing.priceFocCenti)}</strong></span>
          <span className="cm-card-cta">{listing.mine ? "Ver ficha" : "Ver ficha y comprar"}</span>
        </span>
      </span>
    </button>
  );
}

/** Mercado de personajes: escaparate con modelo 3D, equipo puesto y ficha de compra/venta. */
export function CharacterMarketSection({ apiUrl, token, accountId, focWallet, onRefreshCharacters, iconBase, thumbScope, viewerAssets }: CharacterMarketSectionProps) {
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
  const [publishedListingId, setPublishedListingId] = useState<number | null>(null);
  const [pollStalled, setPollStalled] = useState(false);
  const [pollNonce, setPollNonce] = useState(0);
  const pollFailuresRef = useRef(0);
  const [selectedListingId, setSelectedListingId] = useState<number | null>(null);
  const [appearances, setAppearances] = useState<Record<number, AppearanceEntry>>({});
  const [pending, setPending] = useState<PendingIntent | null>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) || "null") as PendingIntent | null;
      return saved && typeof saved.key === "string" && typeof saved.signature === "string" ? saved : null;
    } catch {
      return null;
    }
  });
  const refreshDoneRef = useRef<number | null>(null);
  const requestedAppearancesRef = useRef<Set<number>>(new Set());
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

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

  // Apariencia y equipo publicado de cada listing: se pide una vez por publicación y se cachea en memoria.
  useEffect(() => {
    const missing = listings.filter((listing) => !requestedAppearancesRef.current.has(listing.id));
    for (const listing of missing) {
      requestedAppearancesRef.current.add(listing.id);
      setAppearances((previous) => ({ ...previous, [listing.id]: { status: "loading" } }));
      getCharacterMarketAppearance(apiUrl, token, listing.id)
        .then((data) => {
          if (mountedRef.current) setAppearances((previous) => ({ ...previous, [listing.id]: { status: "ready", data } }));
        })
        .catch(() => {
          // Se permite reintentar en la próxima actualización de la lista.
          requestedAppearancesRef.current.delete(listing.id);
          if (mountedRef.current) setAppearances((previous) => ({ ...previous, [listing.id]: { status: "error" } }));
        });
    }
  }, [apiUrl, listings, token]);

  useEffect(() => {
    const operationId = pending?.operationId;
    if (!operationId || (operation && TERMINAL.has(operation.status)) || pollStalled) return;
    let active = true;
    let timer: number | undefined;
    const tick = async () => {
      setPolling(true);
      try {
        const next = await getCharacterMarketOperation(apiUrl, token, operationId);
        if (!active) return;
        pollFailuresRef.current = 0;
        setOperation(next);
        if (!TERMINAL.has(next.status)) timer = window.setTimeout(() => void tick(), 1000);
      } catch (readError) {
        if (!active) return;
        pollFailuresRef.current += 1;
        if (pollFailuresRef.current >= MAX_OPERATION_POLL_FAILURES) {
          setPollStalled(true);
          setError(`No se pudo consultar la operación #${operationId}: ${errorMessage(readError)}. No la repitas; pulsa «Reintentar consulta» para volver a comprobarla.`);
          return;
        }
        const delay = Math.min(2000 * 2 ** (pollFailuresRef.current - 1), 10000);
        setError(`No se pudo consultar la operación #${operationId}: ${errorMessage(readError)}. Reintentando en ${Math.round(delay / 1000)} s…`);
        timer = window.setTimeout(() => void tick(), delay);
      } finally {
        if (active) setPolling(false);
      }
    };
    void tick();
    return () => {
      active = false;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [apiUrl, token, pending?.operationId, operation?.status, pollStalled, pollNonce]);

  useEffect(() => {
    if (operation?.status !== "completed" || refreshDoneRef.current === operation.id) return;
    refreshDoneRef.current = operation.id;
    setNotice(operation.resultMessage || "Operación completada.");
    window.dispatchEvent(new Event("forja:foc-updated"));
    void Promise.resolve(onRefreshCharacters());
    void reload();
  }, [operation, onRefreshCharacters, reload]);

  // Si la publicación recién creada aparece en la lista, se abre su ficha para mostrarla.
  useEffect(() => {
    if (publishedListingId === null || loading) return;
    if (listings.some((listing) => listing.id === publishedListingId)) {
      setSelectedListingId(publishedListingId);
      setPublishedListingId(null);
    }
  }, [listings, loading, publishedListingId]);

  const activeOperation = operation !== null && !TERMINAL.has(operation.status);
  const busy = sending || polling || activeOperation;
  const unresolved = Boolean(pending && !pending.operationId);
  const blocked = busy || unresolved;
  const canTrade = Boolean(status?.canTrade);
  const suggestedPrice = useMemo(() => focCentiToInput(status?.minPriceFocCenti ?? 100), [status?.minPriceFocCenti]);
  const ownActive = listings.filter((listing) => listing.mine);

  const selectedListing = listings.find((listing) => listing.id === selectedListingId) ?? null;
  const selectedEntry = selectedListing ? appearances[selectedListing.id] : undefined;
  const selectedAppearance = selectedEntry?.status === "ready" ? selectedEntry.data : null;

  const portraitJobs = useMemo<CharacterPortraitJob[]>(() => {
    if (!thumbScope) return [];
    const jobs: CharacterPortraitJob[] = [];
    const ordered = [...listings].sort((left, right) => Number(right.id === selectedListingId) - Number(left.id === selectedListingId));
    for (const listing of ordered) {
      const entry = appearances[listing.id];
      if (!entry || entry.status !== "ready") continue;
      jobs.push({
        key: portraitKey(listing.characterGuid, entry.data.portraitHash, `market:${thumbScope}`),
        appearance: toViewerAppearance(entry.data),
      });
    }
    return jobs;
  }, [appearances, listings, selectedListingId, thumbScope]);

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
    pollFailuresRef.current = 0;
    setPollStalled(false);
    setSending(true); setError(null); setNotice(null);
    try {
      const created = intent.action === "create"
        ? await createCharacterMarketListing(apiUrl, token, intent.characterGuid, intent.priceFocCenti, intent.key)
        : intent.action === "cancel"
          ? await cancelCharacterMarketListing(apiUrl, token, intent.listingId!, intent.key)
          : await buyCharacterMarketListing(apiUrl, token, intent.listingId!, intent.priceFocCenti, intent.key);
      setOperation(created);
      if (intent.action === "create" && created.listingId) setPublishedListingId(created.listingId);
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
  const selectedStatus: "loading" | "ready" | "error" = selectedEntry?.status ?? "loading";
  const { sheetRef, isSheet } = useSheetDialog(Boolean(selectedListing), () => setSelectedListingId(null));

  return (
    <div className="section-stack character-market">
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
              {pending.operationId && <p className="small-muted">Recibo #{pending.operationId}{polling ? " · consultando." : ""}</p>}
            </div>
          </div>
          <div className="panel-actions">
            {!pending.operationId && !busy && <Button variant="primary" onClick={() => void dispatch(pending)}>Reintentar</Button>}
            {(!pending.operationId || operation?.status === "completed" || operation?.status === "failed") && !busy && (
              <Button variant="quiet" onClick={() => { savePending(null); setOperation(null); setNotice(null); setError(null); setPollStalled(false); }}>Descartar recibo</Button>
            )}
            {pollStalled && pending.operationId && !(operation && TERMINAL.has(operation.status)) && (
              <Button variant="primary" icon={<RefreshCw size={15} aria-hidden="true" />} onClick={() => { pollFailuresRef.current = 0; setPollStalled(false); setError(null); setPollNonce((value) => value + 1); }}>Reintentar consulta</Button>
            )}
          </div>
        </Panel>
      )}

      {loading && !status ? (
        <div className="inline-state"><LoaderCircle size={18} className="spin" aria-hidden="true" /> Consultando el mercado de personajes.</div>
      ) : status && (
        <>
          <section className="cm-hall" aria-busy={loading || undefined}>
            <div className="cm-hall-head">
              <span className="cm-hall-crest" aria-hidden="true"><MedievalIcon name="crested-helmet" size={30} /></span>
              <div className="cm-hall-copy">
                <h3>Casa de personajes</h3>
                <p>Personajes en venta con su modelo 3D, el equipo que llevan puesto y su progreso. La vista se genera en tu equipo con los archivos de tu cliente.</p>
              </div>
              <div className="cm-hall-stats">
                <div><small>En venta</small><strong>{listings.length}</strong></div>
                <div><small>Tus publicaciones</small><strong>{ownActive.length}</strong></div>
              </div>
            </div>
            <div className="cm-hall-facts">
              <span><strong>Saldo FOC disponible</strong>{focWallet ? `${formatFoc(Math.max(0, focWallet.balance - focWallet.reserved), 2)} FOC` : "consultando…"}</span>
              <span><strong>Comisión de venta</strong>{status.commissionBps === 0 ? "sin comisión" : `${(status.commissionBps / 100).toLocaleString("es")} %`}</span>
              <span><strong>Publicación</strong>desde nivel {status.minLevel} · {foc(status.minPriceFocCenti)} a {foc(status.maxPriceFocCenti)}</span>
              <Button variant="quiet" className="cm-hall-refresh" icon={<RefreshCw size={15} aria-hidden="true" />} loading={loading} disabled={busy} onClick={() => void reload()}>Actualizar</Button>
            </div>
          </section>

          <div className="cm-layout">
            <section className="cm-floor" aria-label="Personajes en venta" aria-busy={loading || undefined}>
              <div className="cm-floor-head">
                <h4>En venta ahora</h4>
                <span>{listings.length === 0 ? "Sin publicaciones" : `${listings.length} ${listings.length === 1 ? "personaje" : "personajes"}`}</span>
              </div>
              {listings.length === 0 ? (
                <Panel className="cm-empty">
                  <span className="cm-empty-crest" aria-hidden="true"><MedievalIcon name="crested-helmet" size={40} /></span>
                  <h3>Ningún personaje en venta</h3>
                  <p>No hay personajes publicados en este momento. Si tienes algún personaje disponible en tu cuenta, puedes ponerlo en venta desde abajo.</p>
                </Panel>
              ) : (
                <div className="character-market-grid">
                  {listings.map((listing) => {
                    const entry = appearances[listing.id];
                    const appearance = entry?.status === "ready" ? entry.data : undefined;
                    const appearanceStatus = entry?.status ?? "loading";
                    const thumbKey = appearance && thumbScope
                      ? portraitKey(listing.characterGuid, appearance.portraitHash, `market:${thumbScope}`)
                      : null;
                    return (
                      <CharacterListingCard
                        key={listing.id}
                        listing={listing}
                        appearance={appearance}
                        appearanceStatus={appearanceStatus}
                        thumbKey={thumbKey}
                        iconBase={iconBase}
                        selected={selectedListingId === listing.id}
                        onSelect={() => setSelectedListingId(listing.id)}
                      />
                    );
                  })}
                </div>
              )}
            </section>

            {isSheet && <div className="sheet-backdrop" aria-hidden="true" onClick={() => setSelectedListingId(null)} />}
            <aside ref={sheetRef} className={`cm-detail${selectedListing ? " has-lot" : ""}`} aria-label="Ficha del personaje" role={isSheet ? "dialog" : undefined} aria-modal={isSheet ? true : undefined}>
              {selectedListing ? (
                <article className="cm-detail-panel" style={{ "--class-color": classColor(selectedListing.class) } as CSSProperties}>
                  <header className="cm-detail-head">
                    <div>
                      <p className="cm-detail-kicker">Ficha del personaje</p>
                      <h3>{selectedListing.characterName}</h3>
                      <p className="cm-detail-meta">Nivel {selectedListing.characterLevel} · {raceName(selectedListing.race)} · {className(selectedListing.class)}</p>
                    </div>
                    <Button variant="quiet" onClick={() => setSelectedListingId(null)}>Cerrar</Button>
                  </header>

                  {selectedAppearance && viewerAssets ? (
                    <div className="cm-stage-detail">
                      <CharacterViewer3D
                        key={`${selectedListing.id}-${selectedAppearance.portraitHash}`}
                        appearance={toViewerAppearance(selectedAppearance)}
                        assets={viewerAssets}
                      />
                      <span className="cm-stage-hint"><MedievalIcon name="crossed-swords" size={13} /> Arrastra para girar · rueda para acercar</span>
                    </div>
                  ) : (
                    <div className="cm-stage-detail cm-stage-placeholder">
                      <span className="cm-detail-emblem" aria-hidden="true"><MedievalIcon name="crested-helmet" size={62} /></span>
                      <p>
                        {selectedStatus === "loading"
                          ? "Cargando apariencia del personaje…"
                          : selectedStatus === "error"
                            ? "La apariencia de esta publicación no está disponible."
                            : !viewerAssets
                              ? "La vista 3D necesita el cliente del juego instalado y seleccionado. El equipo y los datos siguen disponibles."
                              : "Cargando modelo 3D…"}
                      </p>
                    </div>
                  )}

                  <div className="cm-detail-price">
                    <div><small>Precio de venta</small><strong>{foc(selectedListing.priceFocCenti)}</strong></div>
                    <p>
                      {selectedListing.mine
                        ? "Tu publicación: el personaje queda retenido hasta que se venda o canceles."
                        : selectedListing.commissionBps > 0
                          ? `El vendedor recibe ${foc(selectedListing.sellerNetFocCenti)} · comisión ${foc(selectedListing.feeFocCenti)}.`
                          : `El vendedor recibe ${foc(selectedListing.sellerNetFocCenti)} sin comisión.`}
                    </p>
                  </div>

                  <div className="cm-detail-gear">
                    <h4>Equipo puesto</h4>
                    {selectedAppearance ? (
                      selectedAppearance.items.length > 0 ? (
                        <ul className="cm-gear-list">
                          {[...selectedAppearance.items].sort((left, right) => left.slot - right.slot).map((item) => (
                            <li key={`${item.slot}-${item.itemEntry}`} className={`quality-${item.quality}`}>
                              <GearIcon item={item} iconBase={iconBase} size={34} />
                              <span className="cm-gear-copy">
                                <strong>{item.name}</strong>
                                <small>{equipmentSlotName(item.slot)}{item.itemLevel > 0 ? ` · Nivel ${item.itemLevel}` : ""}</small>
                              </span>
                            </li>
                          ))}
                        </ul>
                      ) : <p className="cm-detail-empty">El personaje no tiene equipo puesto.</p>
                    ) : (
                      <p className="cm-detail-empty">{selectedStatus === "loading" ? "Consultando el equipo…" : "Equipo no disponible para esta publicación."}</p>
                    )}
                  </div>

                  {selectedListing.mine ? (
                    <Button variant="quiet" className="cm-detail-action" disabled={blocked} onClick={() => { setNotice(null); setError(null); setAcknowledged(false); setConfirm({ kind: "cancel", listing: selectedListing }); }}>Cancelar publicación</Button>
                  ) : (
                    <Button variant="primary" className="cm-detail-action" disabled={!canTrade || blocked} onClick={() => { setNotice(null); setError(null); setAcknowledged(false); setConfirm({ kind: "buy", listing: selectedListing }); }}>{canTrade ? "Comprar personaje" : "Compras no disponibles"}</Button>
                  )}
                  {!selectedListing.mine && (
                    <p className="cm-detail-note">La compra es definitiva y el personaje debe estar desconectado. Se transfieren su progreso e inventario; no tu cartera FOC, credenciales ni bienes de cuenta.</p>
                  )}
                </article>
              ) : (
                <div className="cm-detail-guide">
                  <span className="cm-detail-crest" aria-hidden="true"><MedievalIcon name="crested-helmet" size={30} /></span>
                  <h3>Ficha del personaje</h3>
                  <p>Elige una tarjeta para ver el modelo 3D del personaje, el equipo que lleva puesto y el desglose de la compra.</p>
                  <ul className="cm-detail-steps">
                    <li><span><strong>Modelo 3D local.</strong> Se genera con los archivos de tu cliente a partir de la apariencia publicada.</span></li>
                    <li><span><strong>Equipo incluido.</strong> El personaje viaja con las piezas que lleva puestas, su inventario y su progreso individual.</span></li>
                    <li><span><strong>Compra definitiva.</strong> La cartera FOC, las credenciales y los bienes de cuenta no se transfieren.</span></li>
                  </ul>
                  <p className="cm-detail-purse"><Coins size={15} aria-hidden="true" /><span>Saldo FOC disponible</span><strong>{focWallet ? `${formatFoc(Math.max(0, focWallet.balance - focWallet.reserved), 2)} FOC` : "consultando…"}</strong></p>
                </div>
              )}
            </aside>
          </div>

          <Panel className="character-market-sellers">
            <div className="panel-heading">
              <div><p className="eyebrow">Tu cuenta</p><h3>Poner un personaje en venta</h3></div>
              <span className="panel-icon"><MedievalIcon name="coins" size={19} /></span>
            </div>
            <p className="small-muted">Al publicar, el personaje sale de tu cuenta y queda retenido hasta que se venda o canceles. Viajan el personaje y su progreso individual; la cartera FOC, las credenciales y los bienes de cuenta no se transfieren.</p>
            {sellers.length === 0 ? (
              <p className="small-muted">No quedan personajes disponibles en tu cuenta para vender.</p>
            ) : (
              <div className="character-market-seller-list">
                {sellers.map((seller) => (
                  <div key={seller.guid} className="character-market-seller-row">
                    <span className="cm-seller-emblem" style={{ color: classColor(seller.class) }} aria-hidden="true"><MedievalIcon name="crested-helmet" size={22} /></span>
                    <div className="cm-seller-copy">
                      <strong style={{ color: classColor(seller.class) }}>{seller.name}</strong>
                      <span>Nivel {seller.level} · {raceName(seller.race)} · {className(seller.class)} · {seller.eligible ? "Listo para publicar" : seller.blocker}</span>
                    </div>
                    <Button variant="quiet" disabled={!canTrade || blocked || !seller.eligible} onClick={() => openSell(seller)}>{seller.eligible ? "Vender personaje" : "No disponible"}</Button>
                  </div>
                ))}
              </div>
            )}
            {ownActive.length > 0 && <p className="small-muted">Tienes {ownActive.length} {ownActive.length === 1 ? "publicación activa" : "publicaciones activas"}. Puedes abrirlas desde el escaparate para cancelarlas.</p>}
          </Panel>
        </>
      )}

      {viewerAssets && portraitJobs.length > 0 && <CharacterMarketStudio jobs={portraitJobs} assets={viewerAssets} />}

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
