import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Coins, History, LoaderCircle, RefreshCw, Search, ShoppingBag, UserRound } from "lucide-react";
import type { CharacterSummary, FocWallet, ShopCatalogResponse, ShopItem, ShopOrder } from "../../types";
import { createShopOrder, getShopCatalog, getShopOrder, listShopOrders } from "../../api";
import { errorMessage, formatMoney } from "../../utils/format";
import { SectionIntro } from "../ui/SectionIntro";
import { Panel } from "../ui/Panel";
import { Button } from "../ui/Button";
import { ShopItemCard } from "../shop/ShopItemCard";
import { ShopDetailPanel } from "../shop/ShopDetailPanel";
import { ShopPurchaseDialog } from "../shop/ShopPurchaseDialog";
import { OrderPrice } from "../shop/ShopPrice";
import { AuctionHousePanel } from "../market/AuctionHousePanel";
import { CharacterMarketSection } from "../market/CharacterMarketSection";

interface ShopSectionProps {
  apiUrl: string;
  token: string;
  accountId: number;
  gamePath: string;
  characterMarketEnabled: boolean;
  selectedCharacter: CharacterSummary | null;
  focWallet: FocWallet | null;
  onRefreshCharacters: () => Promise<void> | void;
}

const STATUS_LABEL: Record<string, string> = { pending: "Procesando", processing: "Procesando", completed: "Completada", failed: "Fallida" };

function formatOrderDate(value: string | null): string {
  if (!value) return "—";
  try { return new Date(value).toLocaleString("es", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }); } catch { return value; }
}

const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));
const PAGE_SIZE = 24;

/** Tienda del reino: catálogo, Casa de Subastas y mercado de personajes. */
export function ShopSection({ apiUrl, token, accountId, gamePath, characterMarketEnabled, selectedCharacter, focWallet, onRefreshCharacters }: ShopSectionProps) {
  const [catalog, setCatalog] = useState<ShopCatalogResponse | null>(null);
  const [history, setHistory] = useState<ShopOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [category, setCategory] = useState("Todas");
  const [search, setSearch] = useState("");
  const [onlyAvailable, setOnlyAvailable] = useState(false);
  const [selectedSku, setSelectedSku] = useState<string | null>(null);
  const [orderMessage, setOrderMessage] = useState<{ kind: "pending" | "success" | "error"; text: string } | null>(null);
  const [lastOrderId, setLastOrderId] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const [purchaseItem, setPurchaseItem] = useState<ShopItem | null>(null);
  const [purchaseBusy, setPurchaseBusy] = useState(false);
  const [purchaseError, setPurchaseError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"shop" | "auctions" | "characters">("shop");
  const loadRequestRef = useRef(0);
  const purchaseInFlightRef = useRef(false);

  const load = useCallback(async () => {
    const requestId = ++loadRequestRef.current;
    setLoading(true);
    setError(null);
    try {
      const guid = selectedCharacter?.guid ?? null;
      const [nextCatalog, nextHistory] = await Promise.all([
        getShopCatalog(apiUrl, token, guid),
        listShopOrders(apiUrl, token, guid),
      ]);
      if (requestId !== loadRequestRef.current) return;
      setCatalog(nextCatalog);
      setHistory(nextHistory);
    } catch (loadError) {
      if (requestId !== loadRequestRef.current) return;
      setError(errorMessage(loadError));
    } finally {
      if (requestId === loadRequestRef.current) setLoading(false);
    }
  }, [apiUrl, token, selectedCharacter?.guid]);

  useEffect(() => {
    loadRequestRef.current += 1;
    setCatalog(null);
    setHistory([]);
    setError(null);
    setCategory("Todas");
    setOrderMessage(null);
    setSelectedSku(null);
    setPage(1);
    setPurchaseItem(null);
    setPurchaseError(null);
    void load();
    return () => { loadRequestRef.current += 1; };
  }, [load]);

  useEffect(() => {
    if (activeTab === "characters" && !characterMarketEnabled) setActiveTab("shop");
  }, [activeTab, characterMarketEnabled]);

  const items = catalog?.items ?? [];
  const categories = ["Todas", ...(catalog?.categories ?? [])];
  const visibleItems = useMemo(() => items.filter((item) => {
    if (category !== "Todas" && item.category !== category) return false;
    if (onlyAvailable && !item.available) return false;
    const term = search.trim().toLowerCase();
    if (term && !item.name.toLowerCase().includes(term) && !item.sku.toLowerCase().includes(term) && !item.category.toLowerCase().includes(term)) return false;
    return true;
  }), [items, category, onlyAvailable, search]);

  const totalPages = Math.max(1, Math.ceil(visibleItems.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pagedItems = visibleItems.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const selectedItem: ShopItem | null = pagedItems.find((item) => item.sku === selectedSku) ?? pagedItems[0] ?? null;
  const storeReady = !error && catalog?.shopEnabled !== false && catalog?.bridgeOnline !== false;
  const focName = catalog?.focName || focWallet?.name || "FOC";

  function openPurchaseDialog() {
    if (!selectedCharacter || !selectedItem || selectedItem.owned || purchaseBusy || purchaseInFlightRef.current || !selectedItem.available || !storeReady) return;
    setOrderMessage(null);
    setPurchaseError(null);
    setPurchaseItem(selectedItem);
    window.dispatchEvent(new Event("forja:foc-updated"));
  }

  function closePurchaseDialog() {
    if (purchaseBusy) return;
    setPurchaseItem(null);
    setPurchaseError(null);
  }

  async function handleBuy(currency: "gold" | "foc") {
    const target = purchaseItem;
    const character = selectedCharacter;
    if (!character || !target || target.owned || purchaseBusy || purchaseInFlightRef.current || !target.available || !storeReady) return;
    purchaseInFlightRef.current = true;
    setPurchaseBusy(true);
    setPurchaseError(null);
    setOrderMessage({ kind: "pending", text: "El servidor está procesando tu compra…" });
    try {
      const created = await createShopOrder(apiUrl, token, character.guid, target.sku, currency, target.priceCopper, Math.round(target.priceFoc * 100));
      setLastOrderId(created.id);
      window.dispatchEvent(new Event("forja:foc-updated"));
      let current: ShopOrder | null = null;
      for (let attempt = 0; attempt < 40; attempt += 1) {
        await sleep(750);
        try {
          current = await getShopOrder(apiUrl, token, created.id);
        } catch {
          continue;
        }
        if (current.status === "completed") {
          setOrderMessage({
            kind: "success",
              text: current.kind === "mount" ? `${current.itemName} aprendida. Ya está en tu colección.` : `${current.itemName} enviado por correo del juego.`,
          });
          setPurchaseItem(null);
          setPurchaseError(null);
          window.dispatchEvent(new Event("forja:foc-updated"));
          await Promise.all([load(), Promise.resolve(onRefreshCharacters())]);
          break;
        }
        if (current.status === "failed") {
          const failure = current.error || "El servidor rechazó la compra.";
          setOrderMessage({ kind: "error", text: failure });
          setPurchaseError(failure);
          window.dispatchEvent(new Event("forja:foc-updated"));
          await Promise.all([load(), Promise.resolve(onRefreshCharacters())]);
          await Promise.all([load(), Promise.resolve(onRefreshCharacters())]);
          break;
        }
        current = null;
      }
      if (current === null) {
        setOrderMessage({ kind: "pending", text: `El pedido #${created.id} sigue en proceso o no se pudo consultar su estado. Revisa el historial antes de volver a comprar.` });
        setPurchaseItem(null);
        setPurchaseError(null);
        window.dispatchEvent(new Event("forja:foc-updated"));
        await Promise.all([load(), Promise.resolve(onRefreshCharacters())]);
      }
    } catch (buyError) {
      const failure = errorMessage(buyError);
      setOrderMessage({ kind: "error", text: failure });
      // El POST pudo commitear aunque la respuesta se perdiera: cerramos el intento
      // y reconciliamos con el servidor; nunca dejamos el mismo botón listo para duplicar.
      setPurchaseItem(null);
      setPurchaseError(null);
      window.dispatchEvent(new Event("forja:foc-updated"));
      await Promise.all([load(), Promise.resolve(onRefreshCharacters())]);
    } finally {
      purchaseInFlightRef.current = false;
      setPurchaseBusy(false);
    }
  }

  const busyOrder = history.find((order) => order.id === lastOrderId && order.status !== "completed" && order.status !== "failed");

  return (
    <div className="section-stack shop-stack">
      <SectionIntro
        eyebrow="Mercado del reino"
        title="La tienda del reino"
        description="Compra monturas, consumibles y objetos para tu personaje, participa en la Casa de Subastas o compra y vende personajes con FOC. Las operaciones se validan en el servidor."
      />

      <div className="inventory-tabs shop-tabs" role="group" aria-label="Tienda del reino, Casa de Subastas o Personajes">
        <button type="button" aria-pressed={activeTab === "shop"} className={activeTab === "shop" ? "active" : ""} onClick={() => setActiveTab("shop")}><ShoppingBag size={16} aria-hidden="true" /> Tienda del reino</button>
        <button type="button" aria-pressed={activeTab === "auctions"} className={activeTab === "auctions" ? "active" : ""} onClick={() => setActiveTab("auctions")}><Coins size={16} aria-hidden="true" /> Casa de Subastas</button>
        {characterMarketEnabled && <button type="button" aria-pressed={activeTab === "characters"} className={activeTab === "characters" ? "active" : ""} onClick={() => setActiveTab("characters")}><UserRound size={16} aria-hidden="true" /> Personajes</button>}
      </div>

      {activeTab === "auctions" ? (
        <AuctionHousePanel apiUrl={apiUrl} token={token} selectedCharacter={selectedCharacter} />
      ) : activeTab === "characters" && characterMarketEnabled ? (
        <CharacterMarketSection apiUrl={apiUrl} token={token} accountId={accountId} focWallet={focWallet} onRefreshCharacters={onRefreshCharacters} />
      ) : (
      <>
      {!selectedCharacter && (
        <Panel className="shop-character-notice">
          <UserRound size={20} aria-hidden="true" />
          <div>
            <strong>Selecciona un personaje para comprar</strong>
            <p>Usa el selector de personaje de la barra superior. El saldo de oro y la disponibilidad de cada artículo cambiarán según el personaje elegido.</p>
          </div>
        </Panel>
      )}

      {catalog && catalog.shopEnabled === false && (
        <Panel className="shop-character-notice shop-maintenance-notice">
          <AlertTriangle size={20} aria-hidden="true" />
          <div><strong>Tienda en mantenimiento</strong><p>Un administrador ha desactivado temporalmente las compras. Puedes seguir consultando el catálogo, pero no crear pedidos nuevos.</p></div>
        </Panel>
      )}
      {catalog && catalog.bridgeOnline === false && (
        <Panel className="shop-character-notice shop-maintenance-notice">
          <AlertTriangle size={20} aria-hidden="true" />
          <div><strong>El puente de la tienda no responde</strong><p>El servidor del juego no está procesando pedidos en este momento. Las compras se desbloquearán cuando se recupere la conexión.</p></div>
        </Panel>
      )}

      <div className="shop-toolbar">
        <div className="shop-search">
          <Search size={17} aria-hidden="true" />
          <input value={search} onChange={(event) => { setSearch(event.target.value); setOrderMessage(null); setPage(1); }} placeholder="Buscar montura, objeto o SKU…" aria-label="Buscar en la tienda" />
        </div>
        <div className="shop-categories" role="group" aria-label="Categorías de la tienda">
          {categories.map((name) => (
            <button key={name} type="button" aria-pressed={category === name} className={`shop-chip${category === name ? " active" : ""}`} onClick={() => { setCategory(name); setSelectedSku(null); setOrderMessage(null); setPage(1); }}>
              {name}
            </button>
          ))}
        </div>
        <label className="shop-available-toggle">
          <input type="checkbox" checked={onlyAvailable} onChange={(event) => { setOnlyAvailable(event.target.checked); setOrderMessage(null); setPage(1); }} />
          <span>Solo disponible para mi personaje</span>
        </label>
        <Button variant="icon" icon={<RefreshCw size={17} className={loading ? "spin" : ""} aria-hidden="true" />} onClick={() => void load()} title="Actualizar tienda" aria-label="Actualizar tienda" disabled={loading} />
      </div>

      {error && (
        <div className="form-error" role="alert">
          <AlertTriangle size={17} aria-hidden="true" /><span>{error} <button type="button" className="inline-retry" onClick={() => void load()}>Reintentar</button></span>
        </div>
      )}

      {visibleItems.length > 0 && (
        <p className="shop-result-count">{visibleItems.length} {visibleItems.length === 1 ? "artículo" : "artículos"}{selectedCharacter ? ` para ${selectedCharacter.name}` : ""} · Página {currentPage} de {totalPages}</p>
      )}

      <div className="shop-layout">
        <div className="shop-browser">
          {loading && !catalog && <div className="inline-state shop-loading"><LoaderCircle size={18} className="spin" aria-hidden="true" /> Cargando catálogo del reino…</div>}
          {!loading && visibleItems.length === 0 && (
            <Panel className="shop-empty-panel">
              <span className="shop-detail-glyph"><ShoppingBag size={26} aria-hidden="true" /></span>
              <h3>No hay artículos con estos filtros</h3>
              <p>Prueba otra categoría, borra la búsqueda o desactiva «Solo disponible para mi personaje».</p>
            </Panel>
          )}
          {visibleItems.length > 0 && (
            <>
              <div className="shop-grid">
                {pagedItems.map((item) => (
                  <ShopItemCard key={item.sku} item={item} focName={focName} selected={selectedItem?.sku === item.sku} onSelect={() => { setSelectedSku(item.sku); setOrderMessage(null); }} />
                ))}
              </div>
              {totalPages > 1 && (
                <div className="shop-pagination" aria-label="Paginación de la tienda">
                  <Button variant="quiet" disabled={currentPage <= 1} onClick={() => { setPage(currentPage - 1); setSelectedSku(null); setOrderMessage(null); }}>Anterior</Button>
                  <span>Página {currentPage} de {totalPages}</span>
                  <Button variant="quiet" disabled={currentPage >= totalPages} onClick={() => { setPage(currentPage + 1); setSelectedSku(null); setOrderMessage(null); }}>Siguiente</Button>
                </div>
              )}
            </>
          )}
        </div>
        <aside className="shop-detail-column" aria-label="Detalle de compra">
          <ShopDetailPanel item={selectedItem} character={selectedCharacter} busy={purchaseBusy} storeReady={storeReady} gamePath={gamePath} focName={focName} orderMessage={orderMessage} onBuy={openPurchaseDialog} />
        </aside>
      </div>

      <Panel className="shop-history-panel">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">Tus compras</p>
            <h3>Historial reciente</h3>
          </div>
          <span className="panel-icon"><History size={19} aria-hidden="true" /></span>
        </div>
        {history.length === 0 ? (
          <p className="small-muted">Aún no has comprado nada con este personaje. Tus compras aparecerán aquí con su estado.</p>
        ) : (
          <>
            {busyOrder && <p className="small-muted shop-history-pending">Pedido #{busyOrder.id} en proceso…</p>}
            <ul className="shop-history-list">
              {history.slice(0, 8).map((order) => (
                <li key={order.id}>
                  <div className="shop-history-copy">
                    <strong>{order.itemName}</strong>
                    <span>{order.guid === selectedCharacter?.guid ? selectedCharacter?.name ?? order.characterName : order.characterName} · {formatOrderDate(order.processedAt ?? order.createdAt)} · Pedido #{order.id}</span>
                    {order.error && <small className="shop-history-error">{order.error}</small>}
                  </div>
                  <OrderPrice order={order} focName={focName} compact />
                  <span className={`shop-order-status status-${order.status}`}>{STATUS_LABEL[order.status] || order.status}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </Panel>

      <ShopPurchaseDialog
        item={purchaseItem}
        character={selectedCharacter}
        catalog={catalog}
        focWallet={focWallet}
        busy={purchaseBusy}
        error={purchaseError}
        onCancel={closePurchaseDialog}
        onConfirm={(currency) => void handleBuy(currency)}
      />
      </>
      )}
    </div>
  );
}
