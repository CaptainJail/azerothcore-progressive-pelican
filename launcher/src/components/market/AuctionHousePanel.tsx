import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { AlertTriangle, Clock, LoaderCircle, RefreshCw, Search } from "lucide-react";
import type { AuctionHouseItem, AuctionHouseResponse, CharacterSummary } from "../../types";
import { getAuctionHouse } from "../../api";
import { errorMessage, formatMoney } from "../../utils/format";
import { Panel } from "../ui/Panel";
import { Button } from "../ui/Button";
import { MarketTradePanel } from "./MarketTradePanel";

interface AuctionHousePanelProps {
  apiUrl: string;
  token: string;
  selectedCharacter: CharacterSummary | null;
}

function remaining(seconds: number): string {
  if (seconds <= 0) return "Finalizada";
  if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))} min`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h ${Math.floor((seconds % 3600) / 60)} min`;
  return `${Math.floor(seconds / 86400)} d ${Math.floor((seconds % 86400) / 3600)} h`;
}

function houseName(houseId: number): string {
  if (houseId === 1) return "Alianza";
  if (houseId === 2) return "Horda";
  if (houseId === 7) return "Neutra";
  return `Casa ${houseId}`;
}

/** Casa de Subastas: catálogo del reino y panel para pujar o comprar con el personaje desconectado. */
export function AuctionHousePanel({ apiUrl, token, selectedCharacter }: AuctionHousePanelProps) {
  const [auctions, setAuctions] = useState<AuctionHouseResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [searchApplied, setSearchApplied] = useState("");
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

  const now = auctions ? Math.max(auctions.now, nowTick) : Math.floor(Date.now() / 1000);
  const marketAuction = auctions?.items.find((item) => item.id === marketAuctionId) ?? null;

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
      <Panel className="auction-toolbar-panel">
        <form className="auction-search" onSubmit={handleSearch}>
          <Search size={17} aria-hidden="true" />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar por nombre de objeto…" aria-label="Buscar subastas por objeto" maxLength={80} />
          <Button type="submit" variant="primary" loading={loading}>Buscar</Button>
          <Button variant="quiet" icon={<RefreshCw size={15} aria-hidden="true" />} loading={loading} onClick={() => void loadAuctions(searchApplied)}>Actualizar</Button>
        </form>
      </Panel>
      {error && (
        <div className="form-error" role="alert">
          <AlertTriangle size={17} aria-hidden="true" /><span>{error} <button type="button" className="inline-retry" onClick={() => void loadAuctions(searchApplied)}>Reintentar</button></span>
        </div>
      )}
      {!auctions && !error ? (
        <div className="inline-state"><LoaderCircle size={18} className="spin" aria-hidden="true" /> Cargando subastas…</div>
      ) : !auctions ? (
        error ? null : <Panel><p className="small-muted">No hay subastas activas todavía.</p></Panel>
      ) : auctions.items.length === 0 ? (
        <Panel><p className="small-muted">No hay subastas activas{searchApplied ? ` para «${searchApplied}»` : ""}.</p></Panel>
      ) : (
        <Panel>
          <p className="small-muted auction-count">{auctions.items.length} subastas activas{searchApplied ? ` para «${searchApplied}»` : ""} · ordenadas por tiempo restante.</p>
          <div className="auction-table-wrap">
            <table className="auction-table">
              <thead><tr><th>Objeto</th><th>Cant.</th><th>Casa</th><th>Puja actual</th><th>Compra directa</th><th><span className="auction-th"><Clock size={12} aria-hidden="true" /> Restante</span></th><th>Acciones</th></tr></thead>
              <tbody>
                {auctions.items.map((auction: AuctionHouseItem) => (
                  <tr key={auction.id} className={auction.mine ? "mine" : ""}>
                    <td><span className={`auction-item-name quality-${auction.quality}`}>{auction.name}</span><small>#{auction.itemEntry}{auction.itemLevel > 0 ? ` · ilvl ${auction.itemLevel}` : ""}{auction.mine ? " · tuya" : ""}</small></td>
                    <td>{auction.count}</td>
                    <td>{houseName(auction.houseId)}</td>
                    <td>{formatMoney(auction.currentBid)}</td>
                    <td>{auction.buyoutPrice > 0 ? formatMoney(auction.buyoutPrice) : "—"}</td>
                    <td>{remaining(auction.endsAt - now)}</td>
                    <td><Button variant="quiet" disabled={auction.mine || !selectedCharacter} onClick={() => setMarketAuctionId(auction.id)}>{auction.mine ? "Tu subasta" : "Pujar o comprar"}</Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
      {marketAuction && selectedCharacter && (
        <MarketTradePanel
          key={`${selectedCharacter.guid}-${marketAuction.id}`}
          apiUrl={apiUrl}
          token={token}
          character={selectedCharacter}
          auction={marketAuction}
          onClose={() => setMarketAuctionId(null)}
          onCompleted={() => { void loadAuctions(searchApplied); }}
        />
      )}
    </>
  );
}
