import { useCallback, useEffect, useState, type FormEvent } from "react";
import { AlertTriangle, Backpack, Clock, Coins, LoaderCircle, RefreshCw, Search, ShoppingCart } from "lucide-react";
import type { AuctionHouseItem, AuctionHouseResponse, CharacterSummary, InventoryItem, InventoryResponse } from "../../types";
import { getAuctionHouse, getCharacterInventory } from "../../api";
import { errorMessage, formatMoney } from "../../utils/format";
import { Panel } from "../ui/Panel";
import { Button } from "../ui/Button";
import { SectionIntro } from "../ui/SectionIntro";

interface InventorySectionProps {
  apiUrl: string;
  token: string;
  selectedCharacter: CharacterSummary | null;
}

const LOCATIONS = ["Todo", "Equipo", "Mochila", "Bolsa", "Banco", "Llavero"];
const QUALITY_NAMES = ["Común", "Poco común", "Raro", "Épico", "Legendario", "Artefacto", "Reliquia"];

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

/** Inventario de solo lectura del personaje y espejo de la Casa de Subastas. */
export function InventorySection({ apiUrl, token, selectedCharacter }: InventorySectionProps) {
  const [tab, setTab] = useState<"inventory" | "auctions">("inventory");
  const [inventory, setInventory] = useState<InventoryResponse | null>(null);
  const [auctions, setAuctions] = useState<AuctionHouseResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [location, setLocation] = useState("Todo");
  const [query, setQuery] = useState("");
  const [searchApplied, setSearchApplied] = useState("");
  const [nowTick, setNowTick] = useState(Math.floor(Date.now() / 1000));

  const loadInventory = useCallback(async () => {
    if (!selectedCharacter) { setInventory(null); return; }
    setLoading(true);
    try {
      setInventory(await getCharacterInventory(apiUrl, token, selectedCharacter.guid));
      setError(null);
    } catch (loadError) {
      setError(errorMessage(loadError));
    } finally { setLoading(false); }
  }, [apiUrl, token, selectedCharacter]);

  const loadAuctions = useCallback(async (search: string) => {
    setLoading(true);
    try {
      setAuctions(await getAuctionHouse(apiUrl, token, search));
      setError(null);
    } catch (loadError) {
      setError(errorMessage(loadError));
    } finally { setLoading(false); }
  }, [apiUrl, token]);

  useEffect(() => {
    setLocation("Todo");
    setError(null);
    if (selectedCharacter) void loadInventory();
    else setInventory(null);
  }, [selectedCharacter?.guid, loadInventory]);

  useEffect(() => {
    if (tab === "auctions" && !auctions) void loadAuctions(searchApplied);
  }, [tab, auctions, loadAuctions, searchApplied]);

  useEffect(() => {
    if (tab !== "auctions") return;
    const timer = window.setInterval(() => setNowTick(Math.floor(Date.now() / 1000)), 30000);
    return () => window.clearInterval(timer);
  }, [tab]);

  function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSearchApplied(query.trim());
    setAuctions(null);
  }

  const items = inventory?.items ?? [];
  const visibleItems = location === "Todo" ? items : items.filter((item) => item.location === location);
  const locationCount = (name: string) => name === "Todo" ? items.length : items.filter((item) => item.location === name).length;
  const now = auctions ? Math.max(auctions.now, nowTick) : Math.floor(Date.now() / 1000);

  return (
    <div className="section-stack inventory-stack">
      <SectionIntro eyebrow="Economía del reino" title="Inventario y subastas" description="Consulta el inventario del personaje seleccionado y las subastas activas del reino. Fase de solo lectura." />

      <div className="inventory-tabs" role="tablist" aria-label="Inventario o Casa de Subastas">
        <button type="button" role="tab" aria-selected={tab === "inventory"} className={tab === "inventory" ? "active" : ""} onClick={() => setTab("inventory")}><Backpack size={16} aria-hidden="true" /> Inventario del personaje</button>
        <button type="button" role="tab" aria-selected={tab === "auctions"} className={tab === "auctions" ? "active" : ""} onClick={() => setTab("auctions")}><ShoppingCart size={16} aria-hidden="true" /> Casa de Subastas</button>
      </div>

      {error && <div className="form-error" role="alert"><AlertTriangle size={17} aria-hidden="true" /><span>{error}</span></div>}

      {tab === "inventory" && (
        <>
          {!selectedCharacter ? (
            <Panel><p className="small-muted">Selecciona un personaje en la barra superior para ver su inventario.</p></Panel>
          ) : (
            <>
              <Panel className="inventory-summary">
                <div className="inventory-summary-title"><span className="panel-icon"><Backpack size={19} aria-hidden="true" /></span><div><p className="eyebrow">Personaje seleccionado</p><h3>{selectedCharacter.name}</h3></div></div>
                <div className="inventory-summary-actions"><span className="small-muted">{items.length} objetos · solo lectura</span><Button variant="quiet" icon={<RefreshCw size={15} aria-hidden="true" />} loading={loading} onClick={() => void loadInventory()}>Actualizar</Button></div>
              </Panel>
              <div className="inventory-filters" role="tablist" aria-label="Filtrar por ubicación">
                {LOCATIONS.map((name) => (
                  <button key={name} type="button" role="tab" aria-selected={location === name} className={location === name ? "active" : ""} onClick={() => setLocation(name)}>{name} <em>{locationCount(name)}</em></button>
                ))}
              </div>
              {loading && !inventory ? (
                <div className="inline-state"><LoaderCircle size={18} className="spin" aria-hidden="true" /> Cargando inventario…</div>
              ) : visibleItems.length === 0 ? (
                <Panel><p className="small-muted">No hay objetos en esta ubicación.</p></Panel>
              ) : (
                <div className="inventory-grid">
                  {visibleItems.map((item: InventoryItem) => (
                    <Panel key={item.itemGuid} className={`inventory-item quality-${item.quality}`}>
                      <div className="inventory-item-head"><span className="inventory-item-badge">{item.itemLevel > 0 ? item.itemLevel : item.itemEntry}</span><span className="inventory-item-location">{item.location}</span></div>
                      <strong title={item.name}>{item.name}</strong>
                      <p>{QUALITY_NAMES[item.quality] ?? "Común"}{item.count > 1 ? ` · x${item.count}` : ""}</p>
                      <small>#{item.itemEntry} · ranura {item.slot}{item.bag ? ` (bolsa ${item.bag})` : ""}</small>
                    </Panel>
                  ))}
                </div>
              )}
            </>
          )}
        </>
      )}

      {tab === "auctions" && (
        <>
          <div className="form-notice" role="status"><Coins size={17} aria-hidden="true" /><span>Vista de solo lectura: muestra las subastas activas de la Casa de Subastas en el juego. Comprar, pujar o publicar desde el launcher llegará en la siguiente fase.</span></div>
          <Panel className="auction-toolbar-panel">
            <form className="auction-search" onSubmit={handleSearch}>
              <Search size={17} aria-hidden="true" />
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar por nombre de objeto…" aria-label="Buscar subastas por objeto" maxLength={80} />
              <Button type="submit" variant="primary" loading={loading}>Buscar</Button>
              <Button variant="quiet" icon={<RefreshCw size={15} aria-hidden="true" />} onClick={() => setAuctions(null)}>Actualizar</Button>
            </form>
          </Panel>
          {loading && !auctions ? (
            <div className="inline-state"><LoaderCircle size={18} className="spin" aria-hidden="true" /> Cargando subastas…</div>
          ) : !auctions || auctions.items.length === 0 ? (
            <Panel><p className="small-muted">No hay subastas activas{searchApplied ? ` para «${searchApplied}»` : ""}.</p></Panel>
          ) : (
            <Panel>
              <p className="small-muted auction-count">{auctions.items.length} subastas activas{searchApplied ? ` para «${searchApplied}»` : ""} · ordenadas por tiempo restante.</p>
              <div className="auction-table-wrap">
                <table className="auction-table">
                  <thead><tr><th>Objeto</th><th>Cant.</th><th>Casa</th><th>Puja actual</th><th>Compra directa</th><th><Clock size={12} aria-hidden="true" /> Restante</th></tr></thead>
                  <tbody>
                    {auctions.items.map((auction: AuctionHouseItem) => (
                      <tr key={auction.id} className={auction.mine ? "mine" : ""}>
                        <td><span className={`auction-item-name quality-${auction.quality}`}>{auction.name}</span><small>#{auction.itemEntry}{auction.itemLevel > 0 ? ` · ilvl ${auction.itemLevel}` : ""}{auction.mine ? " · tuya" : ""}</small></td>
                        <td>{auction.count}</td>
                        <td>{houseName(auction.houseId)}</td>
                        <td>{formatMoney(auction.currentBid)}</td>
                        <td>{auction.buyoutPrice > 0 ? formatMoney(auction.buyoutPrice) : "—"}</td>
                        <td>{remaining(auction.endsAt - now)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          )}
        </>
      )}
    </div>
  );
}
