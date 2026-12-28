import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { AlertTriangle, ArrowDownUp, ChevronDown, Clock, LoaderCircle, RefreshCw, Search } from "lucide-react";
import type { AuctionHouseItem, AuctionHouseResponse, CharacterSummary } from "../../types";
import { getAuctionHouse } from "../../api";
import { errorMessage, formatMoney } from "../../utils/format";
import { Panel } from "../ui/Panel";
import { Button } from "../ui/Button";
import { MarketTradePanel } from "./MarketTradePanel";
import { MedievalIcon } from "../ui/MedievalIcon";
import { useSheetDialog } from "../../hooks/useSheetDialog";

interface AuctionHousePanelProps {
  apiUrl: string;
  token: string;
  iconBase?: string | null;
  selectedCharacter: CharacterSummary | null;
}

type AuctionFilter = "all" | "ending" | "buyout" | "mine";
type AuctionSort = "ending" | "bid" | "buyout" | "quality";

const SOON_SECONDS = 3600;
const FILTERS: { id: AuctionFilter; label: string }[] = [
  { id: "all", label: "Todos" },
  { id: "ending", label: "Cierran pronto" },
  { id: "buyout", label: "Compra directa" },
  { id: "mine", label: "Tuyas" },
];
const SORTS: { id: AuctionSort; label: string }[] = [
  { id: "ending", label: "Cierre más próximo" },
  { id: "bid", label: "Puja más baja" },
  { id: "buyout", label: "Compra directa más baja" },
  { id: "quality", label: "Mayor calidad" },
];
const SORT_LABEL: Record<AuctionSort, string> = {
  ending: "por cierre más próximo",
  bid: "por puja más baja",
  buyout: "por compra directa más baja",
  quality: "por mayor calidad",
};

function houseName(houseId: number): string {
  if (houseId === 1) return "Alianza";
  if (houseId === 2) return "Horda";
  if (houseId === 7) return "Neutra";
  return `Casa ${houseId}`;
}

function houseIcon(houseId: number): string {
  if (houseId === 1) return "checked-shield";
  if (houseId === 2) return "crown";
  return "round-shield";
}

function houseClass(houseId: number): string {
  if (houseId === 1) return " house-alliance";
  if (houseId === 2) return " house-horde";
  if (houseId === 7) return " house-neutral";
  return "";
}

function remaining(seconds: number): string {
  if (seconds <= 0) return "Finalizada";
  if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))} min`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h ${Math.floor((seconds % 3600) / 60)} min`;
  return `${Math.floor(seconds / 86400)} d ${Math.floor((seconds % 86400) / 3600)} h`;
}

function urgencyClass(left: number): string {
  if (left <= 0) return " ended";
  if (left <= 600) return " critical";
  if (left <= 3600) return " ending";
  return "";
}

function AuctionLotArt({ auction, iconBase }: { auction: AuctionHouseItem; iconBase?: string | null }) {
  const [failed, setFailed] = useState(false);
  const iconName = auction.iconName?.toLowerCase().replace(/[^a-z0-9_]/g, "") || null;
  const url = iconBase && !failed
    ? iconName
      ? `${iconBase}/icons/${encodeURIComponent(iconName)}.png`
      : auction.displayId && auction.displayId > 0
        ? `${iconBase}/icons/display/${auction.displayId}.png`
        : null
    : null;
  return (
    <span className="auction-lot-art">
      {url ? <img src={url} alt="" loading="lazy" onError={() => setFailed(true)} /> : (
        <MedievalIcon name={houseIcon(auction.houseId)} size={40} />
      )}
      <span className="auction-lot-count" aria-label={`Cantidad ${auction.count}`}>x{auction.count}</span>
    </span>
  );
}

interface AuctionLotProps {
  auction: AuctionHouseItem;
  now: number;
  selected: boolean;
  iconBase?: string | null;
  onSelect: () => void;
}

function AuctionLot({ auction, now, selected, iconBase, onSelect }: AuctionLotProps) {
  const left = auction.endsAt - now;
  const classes = [
    "auction-lot",
    `quality-${auction.quality}`,
    houseClass(auction.houseId).trim(),
    auction.mine ? "mine" : "",
    selected ? "selected" : "",
    urgencyClass(left).trim(),
  ].filter(Boolean).join(" ");
  const cta = auction.mine
    ? "Ver detalle"
    : left <= 0
      ? "Subasta finalizada"
      : auction.buyoutPrice > 0
        ? "Pujar o comprar"
        : "Pujar";
  return (
    <button type="button" className={classes} onClick={onSelect} aria-pressed={selected}>
      <span className="auction-lot-top">
        <span className="auction-lot-house">
          <MedievalIcon name={houseIcon(auction.houseId)} size={15} />
          {houseName(auction.houseId)}
        </span>
        {auction.mine && <span className="auction-lot-own">Tu subasta</span>}
        <span className="auction-lot-timer"><Clock size={13} aria-hidden="true" /> {remaining(left)}</span>
      </span>
      <span className="auction-lot-main">
        <AuctionLotArt auction={auction} iconBase={iconBase} />
        <span className="auction-lot-copy">
          <span className={`auction-item-name quality-${auction.quality}`}>{auction.name}</span>
          <span className="auction-lot-meta">
            Lote #{auction.id} · Objeto #{auction.itemEntry}{auction.itemLevel > 0 ? ` · Nivel ${auction.itemLevel}` : ""}
          </span>
        </span>
      </span>
      <span className="auction-lot-prices">
        <span className="auction-price-cell">
          <small>Puja actual</small>
          <strong>{formatMoney(auction.currentBid)}</strong>
          <em>{auction.currentBid > auction.startBid ? `Salida ${formatMoney(auction.startBid)}` : "Precio de salida"}</em>
        </span>
        <span className="auction-price-cell auction-price-buyout">
          <small>Compra directa</small>
          <strong>{auction.buyoutPrice > 0 ? formatMoney(auction.buyoutPrice) : "—"}</strong>
          <em>{auction.buyoutPrice > 0 ? "Entrega por correo" : "Solo admite pujas"}</em>
        </span>
      </span>
      <span className="auction-lot-foot">
        <span className="auction-lot-cta">{cta}</span>
      </span>
    </button>
  );
}

/** Casa de Subastas: tablón de lotes con filtros, orden y mesa de puja para el personaje desconectado. */
export function AuctionHousePanel({ apiUrl, token, iconBase, selectedCharacter }: AuctionHousePanelProps) {
  const [auctions, setAuctions] = useState<AuctionHouseResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [searchApplied, setSearchApplied] = useState("");
  const [filter, setFilter] = useState<AuctionFilter>("all");
  const [sort, setSort] = useState<AuctionSort>("ending");
  const [marketAuctionId, setMarketAuctionId] = useState<number | null>(null);
  const [nowTick, setNowTick] = useState(Math.floor(Date.now() / 1000));
  const auctionSeqRef = useRef(0);

  const loadAuctions = useCallback(async (search: string) => {
    const seq = ++auctionSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const next = await getAuctionHouse(apiUrl, token, search);
      if (seq !== auctionSeqRef.current) return;
      setAuctions(next);
    } catch (loadError) {
      if (seq === auctionSeqRef.current) setError(errorMessage(loadError));
    } finally {
      if (seq === auctionSeqRef.current) setLoading(false);
    }
  }, [apiUrl, token]);

  useEffect(() => {
    auctionSeqRef.current += 1;
    setAuctions(null);
    setError(null);
    setFilter("all");
    setMarketAuctionId(null);
    void loadAuctions(searchApplied);
  }, [loadAuctions, searchApplied]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowTick(Math.floor(Date.now() / 1000)), 30000);
    return () => {
      auctionSeqRef.current += 1;
      window.clearInterval(timer);
    };
  }, []);

  function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const term = query.trim();
    setMarketAuctionId(null);
    if (term === searchApplied) void loadAuctions(term);
    else setSearchApplied(term);
  }

  function clearSearch() {
    setQuery("");
    setMarketAuctionId(null);
    if (searchApplied === "") void loadAuctions("");
    else setSearchApplied("");
  }

  const now = auctions ? Math.max(auctions.now, nowTick) : Math.floor(Date.now() / 1000);
  const marketAuction = auctions?.items.find((item) => item.id === marketAuctionId) ?? null;
  const { sheetRef, isSheet } = useSheetDialog(Boolean(marketAuction), () => setMarketAuctionId(null));

  const counts = useMemo(() => {
    const items = auctions?.items ?? [];
    let ending = 0, buyout = 0, mine = 0;
    for (const item of items) {
      const left = item.endsAt - now;
      if (left > 0 && left <= SOON_SECONDS) ending += 1;
      if (item.buyoutPrice > 0) buyout += 1;
      if (item.mine) mine += 1;
    }
    return { all: items.length, ending, buyout, mine } as Record<AuctionFilter, number>;
  }, [auctions, now]);

  const visibleLots = useMemo(() => {
    const items = (auctions?.items ?? []).filter((item) => {
      const left = item.endsAt - now;
      if (filter === "ending") return left > 0 && left <= SOON_SECONDS;
      if (filter === "buyout") return item.buyoutPrice > 0;
      if (filter === "mine") return item.mine;
      return true;
    });
    if (sort === "ending") return [...items].sort((left, right) => left.endsAt - right.endsAt);
    if (sort === "bid") return [...items].sort((left, right) => left.currentBid - right.currentBid || left.endsAt - right.endsAt);
    if (sort === "buyout") {
      return [...items].sort((left, right) => (left.buyoutPrice || Number.MAX_SAFE_INTEGER) - (right.buyoutPrice || Number.MAX_SAFE_INTEGER) || left.endsAt - right.endsAt);
    }
    return [...items].sort((left, right) => right.quality - left.quality || left.currentBid - right.currentBid || left.endsAt - right.endsAt);
  }, [auctions, filter, sort, now]);

  const total = auctions?.items.length ?? 0;
  const hasFilters = filter !== "all" || searchApplied !== "";
  const sortedContent = auctions !== null && total > 0;

  return (
    <>
      {!selectedCharacter && (
        <Panel className="shop-character-notice">
          <AlertTriangle size={20} aria-hidden="true" />
          <div>
            <strong>Selecciona un personaje para operar</strong>
            <p>Usa el selector de la barra superior. Podrás consultar las subastas y pujar o comprar con el personaje elegido.</p>
          </div>
        </Panel>
      )}

      <Panel className={`auction-hall${loading ? " is-loading" : ""}`} aria-busy={loading || undefined}>
        <div className="auction-hall-head">
          <span className="auction-hall-crest" aria-hidden="true"><MedievalIcon name="knight-banner" size={30} /></span>
          <div className="auction-hall-copy">
            <h3>Casa de Subastas</h3>
            <p>Lotes publicados por todo el reino. Puja o compra con tu personaje desconectado; el servidor confirma cada operación.</p>
          </div>
          {selectedCharacter && (
            <div className="auction-hall-purse">
              <small>Oro de {selectedCharacter.name}</small>
              <strong>{formatMoney(selectedCharacter.money)}</strong>
            </div>
          )}
        </div>

        <form className="auction-search" onSubmit={handleSearch}>
          <Search size={17} aria-hidden="true" />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar por nombre de objeto…" aria-label="Buscar subastas por objeto" maxLength={80} />
          <Button type="submit" variant="primary" loading={loading}>Buscar</Button>
          <Button variant="quiet" icon={<RefreshCw size={15} aria-hidden="true" />} loading={loading} onClick={() => void loadAuctions(searchApplied)}>Actualizar</Button>
        </form>

        <div className="auction-hall-filters">
          <div className="auction-filter-chips" role="group" aria-label="Filtrar lotes">
            {FILTERS.map((option) => (
              <button
                key={option.id}
                type="button"
                className={`auction-chip${filter === option.id ? " active" : ""}`}
                aria-pressed={filter === option.id}
                disabled={!auctions}
                onClick={() => setFilter(option.id)}
              >
                {option.label}
                <span>{counts[option.id]}</span>
              </button>
            ))}
          </div>
          <label className="auction-sort">
            <ArrowDownUp size={15} aria-hidden="true" />
            <select value={sort} onChange={(event) => setSort(event.target.value as AuctionSort)} aria-label="Ordenar lotes" disabled={!auctions}>
              {SORTS.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
            </select>
            <ChevronDown size={15} aria-hidden="true" />
          </label>
        </div>

        {auctions?.readOnly === true && (
          <p className="auction-hall-lock" role="status">
            <AlertTriangle size={15} aria-hidden="true" />
            El mercado está en modo de solo lectura: puedes consultar los lotes, pero las operaciones no están disponibles ahora mismo.
          </p>
        )}
      </Panel>

      {error && (
        <div className="form-error" role="alert">
          <AlertTriangle size={17} aria-hidden="true" /><span>{error} <button type="button" className="inline-retry" onClick={() => void loadAuctions(searchApplied)}>Reintentar</button></span>
        </div>
      )}

      {!auctions && !error && (
        <div className="inline-state"><LoaderCircle size={18} className="spin" aria-hidden="true" /> Cargando subastas…</div>
      )}

      {auctions && total === 0 && (
        <Panel className="auction-empty">
          <span className="auction-empty-crest" aria-hidden="true"><MedievalIcon name="scroll-unfurled" size={40} /></span>
          <h3>{searchApplied ? "Sin resultados en el pregón" : "El pregón está vacío"}</h3>
          <p>
            {searchApplied
              ? `No hay subastas activas para «${searchApplied}». Prueba con otro nombre de objeto o limpia la búsqueda.`
              : "No hay subastas activas todavía. Cuando los jugadores publiquen objetos en el juego, los lotes aparecerán aquí."}
          </p>
          {searchApplied && <Button variant="quiet" onClick={clearSearch}>Limpiar búsqueda</Button>}
        </Panel>
      )}

      {(sortedContent || marketAuction) && (
        <div className="auction-hall-layout">
          <section className={`auction-floor${loading ? " is-loading" : ""}`} aria-label="Tablón de lotes" aria-busy={loading || undefined}>
            {sortedContent && (
              <div className="auction-floor-head">
                <p aria-live="polite">
                  {visibleLots.length === total
                    ? `${total} ${total === 1 ? "lote" : "lotes"}`
                    : `${visibleLots.length} de ${total} ${total === 1 ? "lote" : "lotes"}`}
                  {searchApplied ? ` para «${searchApplied}»` : ""} · ordenados {SORT_LABEL[sort]}
                </p>
                {hasFilters && (
                  <div className="auction-floor-actions">
                    {filter !== "all" && <button type="button" className="auction-clear" onClick={() => setFilter("all")}>Quitar filtro</button>}
                    {searchApplied !== "" && <button type="button" className="auction-clear" onClick={clearSearch}>Limpiar búsqueda</button>}
                  </div>
                )}
              </div>
            )}
            {visibleLots.length > 0 ? (
              <div className="auction-lot-grid">
                {visibleLots.map((auction) => (
                  <AuctionLot
                    key={auction.id}
                    auction={auction}
                    now={now}
                    selected={marketAuctionId === auction.id}
                    iconBase={iconBase}
                    onSelect={() => setMarketAuctionId(marketAuctionId === auction.id ? null : auction.id)}
                  />
                ))}
              </div>
            ) : total > 0 ? (
              <Panel className="auction-empty auction-empty-compact">
                <span className="auction-empty-crest" aria-hidden="true"><MedievalIcon name="tied-scroll" size={34} /></span>
                <h3>Ningún lote coincide con estos filtros</h3>
                <p>El tablón tiene {total} {total === 1 ? "lote" : "lotes"}, pero ninguno cumple la selección actual.</p>
                <Button variant="quiet" onClick={() => { setFilter("all"); if (searchApplied) clearSearch(); }}>Ver todos los lotes</Button>
              </Panel>
            ) : null}
          </section>

          {isSheet && <div className="sheet-backdrop" aria-hidden="true" onClick={() => setMarketAuctionId(null)} />}
          <aside ref={sheetRef} className={`auction-desk${marketAuction ? " has-lot" : ""}`} aria-label="Mesa de puja" role={isSheet ? "dialog" : undefined} aria-modal={isSheet ? true : undefined}>
            {marketAuction && selectedCharacter ? (
              <MarketTradePanel
                key={`${selectedCharacter.guid}-${marketAuction.id}`}
                apiUrl={apiUrl}
                token={token}
                character={selectedCharacter}
                auction={marketAuction}
                onClose={() => setMarketAuctionId(null)}
                onCompleted={() => { void loadAuctions(searchApplied); }}
              />
            ) : marketAuction ? (
              <div className="auction-desk-guide auction-desk-selected">
                <span className="auction-desk-crest" aria-hidden="true"><MedievalIcon name="tied-scroll" size={30} /></span>
                <h3>{marketAuction.name}</h3>
                <p>Elige un personaje en la barra superior para pujar o comprar este lote.</p>
                <dl className="auction-desk-facts">
                  <div><dt>Puja actual</dt><dd>{formatMoney(marketAuction.currentBid)}</dd></div>
                  <div><dt>Compra directa</dt><dd>{marketAuction.buyoutPrice > 0 ? formatMoney(marketAuction.buyoutPrice) : "No disponible"}</dd></div>
                  <div><dt>Cierra</dt><dd>{remaining(marketAuction.endsAt - now)}</dd></div>
                </dl>
                <Button variant="quiet" onClick={() => setMarketAuctionId(null)}>Cerrar lote</Button>
              </div>
            ) : (
              <div className="auction-desk-guide">
                <span className="auction-desk-crest" aria-hidden="true"><MedievalIcon name="coins" size={30} /></span>
                <h3>Mesa de puja</h3>
                <p>Elige un lote del tablón para pujar o comprar con tu personaje.</p>
                <ol className="auction-desk-steps">
                  <li><span><strong>Revisa el lote.</strong> La puja actual y la compra directa aparecen en cada tarjeta.</span></li>
                  <li><span><strong>Confirma la operación.</strong> El importe se cobra al confirmar y el servidor valida la subasta.</span></li>
                  <li><span><strong>Recibe el objeto.</strong> Llega por correo del juego; si te superan, el reembolso también.</span></li>
                </ol>
                {selectedCharacter ? (
                  <p className="auction-desk-purse">
                    <MedievalIcon name="coins" size={15} />
                    <span>Oro disponible de {selectedCharacter.name}</span>
                    <strong>{formatMoney(selectedCharacter.money)}</strong>
                  </p>
                ) : (
                  <p className="auction-desk-hint"><AlertTriangle size={15} aria-hidden="true" /> Selecciona un personaje para operar.</p>
                )}
              </div>
            )}
          </aside>
        </div>
      )}
    </>
  );
}
