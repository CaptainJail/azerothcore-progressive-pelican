import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Archive, Backpack, Briefcase, Check, Clock, Coins, KeyRound, Landmark, LayoutGrid, LoaderCircle, RefreshCw, Search, Shield, ShoppingCart } from "lucide-react";
import type { AuctionHouseItem, AuctionHouseResponse, CharacterSummary, InventoryItem, InventoryResponse, VaultItem, VaultResponse } from "../../types";
import { depositToVault, getAuctionHouse, getCharacterInventory, getVault, getViewerStatus, prepareViewer, transferItem, withdrawFromVault } from "../../api";
import { errorMessage, formatMoney } from "../../utils/format";
import { Panel } from "../ui/Panel";
import { Button } from "../ui/Button";
import { SectionIntro } from "../ui/SectionIntro";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { MarketTradePanel } from "../market/MarketTradePanel";

interface InventorySectionProps {
  apiUrl: string;
  token: string;
  selectedCharacter: CharacterSummary | null;
  gamePath: string;
}

type InventoryConfirm =
  | { kind: "deposit"; item: InventoryItem }
  | { kind: "transfer"; item: InventoryItem; target: string }
  | { kind: "withdraw"; item: VaultItem };

const LOCATIONS = ["Todo", "Equipo", "Mochila", "Bolsa", "Banco", "Llavero"];
const QUALITY_NAMES = ["Común", "Poco común", "Raro", "Épico", "Legendario", "Artefacto", "Reliquia"];
const SORTS = [
  { value: "quality", label: "Calidad" },
  { value: "level", label: "Nivel de objeto" },
  { value: "name", label: "Nombre" },
] as const;
const VAULT_PAGE_SIZE = 64;
const LOCATION_ICONS: Record<string, typeof Backpack> = {
  Todo: LayoutGrid,
  Equipo: Shield,
  Mochila: Backpack,
  Bolsa: Briefcase,
  Banco: Landmark,
  Llavero: KeyRound,
};

type SortKey = (typeof SORTS)[number]["value"];
type SlotItem = Pick<InventoryItem, "itemGuid" | "itemEntry" | "count" | "name" | "quality" | "itemLevel" | "displayId" | "icon">;
type PendingOp = { itemGuid: number; source: "inventory" | "vault"; id: number; label: string };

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

function qualityName(quality: number): string {
  return QUALITY_NAMES[quality] ?? "Común";
}

function sortItems<T extends { name: string; quality: number; itemLevel: number }>(items: T[], sort: SortKey): T[] {
  return [...items].sort((a, b) => {
    if (sort === "name") return a.name.localeCompare(b.name, "es");
    if (sort === "level") return b.itemLevel - a.itemLevel || b.quality - a.quality;
    return b.quality - a.quality || b.itemLevel - a.itemLevel || a.name.localeCompare(b.name, "es");
  });
}

function storedAtLabel(unixSeconds: number): string {
  try {
    return new Date(unixSeconds * 1000).toLocaleString("es", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
  } catch {
    return "—";
  }
}

interface ItemSlotProps {
  item: SlotItem;
  iconUrl: string | null;
  selected: boolean;
  pendingLabel?: string;
  tabIndex: number;
  onSelect: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
}

function ItemSlot({ item, iconUrl, selected, pendingLabel, tabIndex, onSelect, onKeyDown }: ItemSlotProps) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      tabIndex={tabIndex}
      data-item-guid={item.itemGuid}
      className={`inventory-slot quality-${item.quality}${selected ? " selected" : ""}${pendingLabel ? " pending" : ""}`}
      aria-label={`${item.name}${item.count > 1 ? `, cantidad ${item.count}` : ""}${pendingLabel ? ", operación en curso" : ""}`}
      title={`${item.name} · ${qualityName(item.quality)}${item.itemLevel > 0 ? ` · ilvl ${item.itemLevel}` : ""}${pendingLabel ? ` · ${pendingLabel}` : ""}`}
      onClick={onSelect}
      onKeyDown={onKeyDown}
    >
      <span className="inventory-slot-art">
        {iconUrl ? <img src={iconUrl} alt="" loading="lazy" /> : <span className="inventory-slot-fallback">{item.itemLevel > 0 ? item.itemLevel : item.itemEntry}</span>}
        {item.count > 1 && <span className="inventory-slot-count">x{item.count}</span>}
        {pendingLabel && <span className="inventory-slot-pending" aria-hidden="true"><LoaderCircle size={18} className="spin" /></span>}
      </span>
    </button>
  );
}

/** Inventario de solo lectura del personaje y espejo de la Casa de Subastas. */
export function InventorySection({ apiUrl, token, selectedCharacter, gamePath }: InventorySectionProps) {
  const [tab, setTab] = useState<"inventory" | "vault" | "auctions">("inventory");
  const [inventory, setInventory] = useState<InventoryResponse | null>(null);
  const [auctions, setAuctions] = useState<AuctionHouseResponse | null>(null);
  const [vault, setVault] = useState<VaultResponse | null>(null);
  const [inventoryLoading, setInventoryLoading] = useState(false);
  const [auctionLoading, setAuctionLoading] = useState(false);
  const [vaultLoading, setVaultLoading] = useState(false);
  const [inventoryError, setInventoryError] = useState<string | null>(null);
  const [auctionError, setAuctionError] = useState<string | null>(null);
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [location, setLocation] = useState("Todo");
  const [inventoryQuery, setInventoryQuery] = useState("");
  const [inventorySort, setInventorySort] = useState<SortKey>("quality");
  const [vaultQuery, setVaultQuery] = useState("");
  const [vaultSort, setVaultSort] = useState<SortKey>("quality");
  const [vaultPage, setVaultPage] = useState(1);
  const [auctionQuery, setAuctionQuery] = useState("");
  const [marketAuctionId, setMarketAuctionId] = useState<number | null>(null);
  const [searchApplied, setSearchApplied] = useState("");
  const [nowTick, setNowTick] = useState(Math.floor(Date.now() / 1000));
  const [iconBase, setIconBase] = useState<string | null>(null);
  const [selectedGuid, setSelectedGuid] = useState<number | null>(null);
  const [selectedVaultGuid, setSelectedVaultGuid] = useState<number | null>(null);
  const [transferFor, setTransferFor] = useState<number | null>(null);
  const [transferTarget, setTransferTarget] = useState("");
  const [pendingOps, setPendingOps] = useState<PendingOp[]>([]);
  const [stageFlash, setStageFlash] = useState<"success" | "error" | null>(null);
  const [inventoryConfirm, setInventoryConfirm] = useState<InventoryConfirm | null>(null);

  const characterGuid = selectedCharacter?.guid ?? null;
  const characterGuidRef = useRef<number | null>(characterGuid);
  characterGuidRef.current = characterGuid;
  const inventorySeqRef = useRef(0);
  const vaultSeqRef = useRef(0);
  const auctionSeqRef = useRef(0);
  const pendingTimersRef = useRef<Map<number, { timeouts: number[]; interval: number }>>(new Map());

  useEffect(() => {
    let active = true;
    let timer: number | undefined;
    if (!gamePath) { setIconBase(null); return; }
    async function loadIconService() {
      try {
        let status = await getViewerStatus(gamePath);
        if (!active) return;
        if (status.state === "missing") {
          status = await prepareViewer(gamePath);
          if (!active) return;
        }
        if (status.state === "ready" && status.baseUrl) {
          setIconBase(status.baseUrl);
          return;
        }
        if (status.state === "preparing") {
          timer = window.setTimeout(() => void loadIconService(), 3500);
        }
      } catch {
        if (active) setIconBase(null);
      }
    }
    void loadIconService();
    return () => { active = false; if (timer) window.clearTimeout(timer); };
  }, [gamePath]);

  function iconSrc(raw?: string | null): string | null {
    if (!iconBase || !raw) return null;
    const clean = raw.replace(/\\/g, "/").split("/").pop()?.replace(/\.blp$/i, "").trim();
    return clean ? `${iconBase}/icons/${encodeURIComponent(clean)}.png` : null;
  }
  function displayIconSrc(displayId?: number): string | null {
    return iconBase && displayId && displayId > 0 ? `${iconBase}/icons/display/${displayId}.png` : null;
  }
  const resolveIcon = (item: { displayId?: number; icon?: string | null }): string | null => displayIconSrc(item.displayId) ?? iconSrc(item.icon);

  function stopTimers(itemGuid: number) {
    const entry = pendingTimersRef.current.get(itemGuid);
    if (!entry) return;
    entry.timeouts.forEach((id) => window.clearTimeout(id));
    window.clearInterval(entry.interval);
    pendingTimersRef.current.delete(itemGuid);
  }

  function stopAllPending() {
    for (const itemGuid of Array.from(pendingTimersRef.current.keys())) stopTimers(itemGuid);
    setPendingOps([]);
  }

  const loadInventory = useCallback(async () => {
    if (characterGuid === null) { setInventory(null); return; }
    const seq = ++inventorySeqRef.current;
    setInventoryLoading(true);
    setInventoryError(null);
    try {
      const next = await getCharacterInventory(apiUrl, token, characterGuid);
      if (seq !== inventorySeqRef.current || characterGuidRef.current !== characterGuid) return;
      setInventory(next);
    } catch (loadError) {
      if (seq === inventorySeqRef.current && characterGuidRef.current === characterGuid) setInventoryError(errorMessage(loadError));
    } finally {
      if (seq === inventorySeqRef.current) setInventoryLoading(false);
    }
  }, [apiUrl, token, characterGuid]);

  const loadVault = useCallback(async () => {
    const seq = ++vaultSeqRef.current;
    setVaultLoading(true);
    setVaultError(null);
    try {
      const next = await getVault(apiUrl, token);
      if (seq !== vaultSeqRef.current) return;
      setVault(next);
    } catch (loadError) {
      if (seq === vaultSeqRef.current) setVaultError(errorMessage(loadError));
    } finally {
      if (seq === vaultSeqRef.current) setVaultLoading(false);
    }
  }, [apiUrl, token]);

  const loadAuctions = useCallback(async (search: string) => {
    const seq = ++auctionSeqRef.current;
    setAuctionLoading(true);
    setAuctionError(null);
    try {
      const next = await getAuctionHouse(apiUrl, token, search);
      if (seq !== auctionSeqRef.current) return;
      setAuctions(next);
    } catch (loadError) {
      if (seq === auctionSeqRef.current) setAuctionError(errorMessage(loadError));
    } finally {
      if (seq === auctionSeqRef.current) setAuctionLoading(false);
    }
  }, [apiUrl, token]);

  function trackPending(op: PendingOp) {
    stopTimers(op.itemGuid);
    const refresh = () => {
      if (op.source === "inventory") void loadInventory();
      else void loadVault();
    };
    const firstRefresh = window.setTimeout(refresh, 1400);
    const timeout = window.setTimeout(() => {
      stopTimers(op.itemGuid);
      setPendingOps((current) => current.filter((entry) => entry.itemGuid !== op.itemGuid));
      setNotice(`La operación #${op.id} sigue pendiente. Actualiza en unos segundos.`);
    }, 20000);
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, 2500);
    pendingTimersRef.current.set(op.itemGuid, { timeouts: [firstRefresh, timeout], interval });
    setPendingOps((current) => [...current.filter((entry) => entry.itemGuid !== op.itemGuid), op]);
  }

  useEffect(() => {
    inventorySeqRef.current += 1;
    vaultSeqRef.current += 1;
    setInventory(null);
    setInventoryError(null);
    setInventoryLoading(false);
    setLocation("Todo");
    setInventoryQuery("");
    setInventorySort("quality");
    setSelectedGuid(null);
    setSelectedVaultGuid(null);
    setVaultQuery("");
    setVaultSort("quality");
    setVaultPage(1);
    setTransferFor(null);
    setTransferTarget("");
    setActionError(null);
    setNotice(null);
    setStageFlash(null);
    setMarketAuctionId(null);
    stopAllPending();
    if (characterGuid !== null) void loadInventory();
  }, [characterGuid, loadInventory]);

  useEffect(() => {
    if (tab === "vault") void loadVault();
  }, [tab, loadVault]);

  useEffect(() => {
    if (tab === "auctions" && !auctions && !auctionLoading && !auctionError) void loadAuctions(searchApplied);
  }, [tab, auctions, auctionLoading, auctionError, loadAuctions, searchApplied]);

  useEffect(() => {
    if (tab !== "auctions") return;
    const timer = window.setInterval(() => setNowTick(Math.floor(Date.now() / 1000)), 30000);
    return () => window.clearInterval(timer);
  }, [tab]);

  useEffect(() => {
    if (pendingOps.length === 0) return;
    const completed = pendingOps.filter((op) => {
      if (op.source === "inventory" && inventory) return !inventory.items.some((item) => item.itemGuid === op.itemGuid);
      if (op.source === "vault" && vault) return !vault.items.some((item) => item.itemGuid === op.itemGuid);
      return false;
    });
    if (completed.length === 0) return;
    completed.forEach((op) => stopTimers(op.itemGuid));
    setPendingOps((current) => current.filter((op) => !completed.some((done) => done.itemGuid === op.itemGuid)));
    setNotice(completed.length === 1 ? `${completed[0].label} completada.` : `${completed.length} operaciones completadas.`);
    setStageFlash("success");
  }, [inventory, vault, pendingOps]);

  useEffect(() => {
    if (actionError) setStageFlash("error");
  }, [actionError]);

  useEffect(() => {
    if (!stageFlash) return;
    const timer = window.setTimeout(() => setStageFlash(null), 650);
    return () => window.clearTimeout(timer);
  }, [stageFlash]);

  useEffect(() => () => {
    inventorySeqRef.current += 1;
    vaultSeqRef.current += 1;
    auctionSeqRef.current += 1;
    pendingTimersRef.current.forEach((entry, itemGuid) => {
      entry.timeouts.forEach((id) => window.clearTimeout(id));
      window.clearInterval(entry.interval);
      pendingTimersRef.current.delete(itemGuid);
    });
  }, []);

  function requestDeposit(item: InventoryItem) {
    if (!selectedCharacter || actionBusy || pendingOps.some((op) => op.itemGuid === item.itemGuid)) return;
    setActionError(null); setNotice(null);
    setInventoryConfirm({ kind: "deposit", item });
  }

  async function handleDeposit(item: InventoryItem) {
    if (!selectedCharacter || actionBusy || pendingOps.some((op) => op.itemGuid === item.itemGuid)) return;
    setActionBusy(`deposit-${item.itemGuid}`); setActionError(null); setNotice(null);
    try {
      const result = await depositToVault(apiUrl, token, selectedCharacter.guid, item.itemGuid);
      setNotice(`Operación #${result.id} enviada: guardando ${item.name} en el baúl…`);
      trackPending({ itemGuid: item.itemGuid, source: "inventory", id: result.id, label: "Guardar en baúl" });
    } catch (actionError) { setActionError(errorMessage(actionError)); }
    finally { setActionBusy(null); }
  }

  function requestTransfer(item: InventoryItem) {
    if (!selectedCharacter || actionBusy || pendingOps.some((op) => op.itemGuid === item.itemGuid)) return;
    const target = transferTarget.trim();
    if (!target) { setActionError("Escribe el nombre del personaje destinatario."); return; }
    setActionError(null); setNotice(null);
    setInventoryConfirm({ kind: "transfer", item, target });
  }

  async function handleTransfer(item: InventoryItem, confirmedTarget?: string) {
    if (!selectedCharacter || actionBusy || pendingOps.some((op) => op.itemGuid === item.itemGuid)) return;
    const target = (confirmedTarget ?? transferTarget).trim();
    if (!target) { setActionError("Escribe el nombre del personaje destinatario."); return; }
    setActionBusy(`transfer-${item.itemGuid}`); setActionError(null); setNotice(null);
    try {
      const result = await transferItem(apiUrl, token, selectedCharacter.guid, target, item.itemGuid);
      setNotice(`Traspaso #${result.id} a ${result.targetName} enviado. Comisión: ${formatMoney(result.feeCopper)}.`);
      setTransferFor(null);
      setTransferTarget("");
      trackPending({ itemGuid: item.itemGuid, source: "inventory", id: result.id, label: "Traspaso de objeto" });
    } catch (actionError) { setActionError(errorMessage(actionError)); }
    finally { setActionBusy(null); }
  }

  function requestWithdraw(item: VaultItem) {
    if (!selectedCharacter || actionBusy || pendingOps.some((op) => op.itemGuid === item.itemGuid)) return;
    setActionError(null); setNotice(null);
    setInventoryConfirm({ kind: "withdraw", item });
  }

  async function handleWithdraw(item: VaultItem) {
    if (!selectedCharacter || actionBusy || pendingOps.some((op) => op.itemGuid === item.itemGuid)) return;
    setActionBusy(`withdraw-${item.itemGuid}`); setActionError(null); setNotice(null);
    try {
      const result = await withdrawFromVault(apiUrl, token, selectedCharacter.guid, item.itemGuid);
      setNotice(`Operación #${result.id} enviada: retirando ${item.name} al personaje ${selectedCharacter.name}…`);
      trackPending({ itemGuid: item.itemGuid, source: "vault", id: result.id, label: "Retiro del baúl" });
    } catch (actionError) { setActionError(errorMessage(actionError)); }
    finally { setActionBusy(null); }
  }

  function switchTab(next: "inventory" | "vault" | "auctions") {
    setTab(next);
    setActionError(null);
    setNotice(null);
  }

  async function executeInventoryConfirm() {
    const request = inventoryConfirm;
    if (!request) return;
    try {
      if (request.kind === "deposit") await handleDeposit(request.item);
      else if (request.kind === "transfer") await handleTransfer(request.item, request.target);
      else await handleWithdraw(request.item);
    } finally {
      setInventoryConfirm(null);
    }
  }

  function handleAuctionSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const term = auctionQuery.trim();
    setSearchApplied(term);
    setAuctions(null);
    setAuctionError(null);
    void loadAuctions(term);
  }

  function selectInventoryItem(itemGuid: number) {
    setSelectedGuid(itemGuid);
    setTransferFor(null);
    setTransferTarget("");
    setActionError(null);
  }

  function handleSlotKeyDown(event: KeyboardEvent<HTMLButtonElement>, isVault: boolean) {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    const grid = event.currentTarget.closest(".inventory-slot-grid");
    if (!grid) return;
    const buttons = Array.from(grid.querySelectorAll<HTMLButtonElement>(".inventory-slot"));
    const index = buttons.indexOf(event.currentTarget);
    if (index < 0) return;
    const styles = window.getComputedStyle(grid);
    const gap = parseFloat(styles.columnGap || styles.gap) || 8;
    const columns = Math.max(1, Math.floor((grid.clientWidth + gap) / (event.currentTarget.offsetWidth + gap)));
    let next = index;
    if (event.key === "Home") next = 0;
    else if (event.key === "End") next = buttons.length - 1;
    else if (event.key === "ArrowLeft") next = Math.max(0, index - 1);
    else if (event.key === "ArrowRight") next = Math.min(buttons.length - 1, index + 1);
    else if (event.key === "ArrowUp") next = Math.max(0, index - columns);
    else if (event.key === "ArrowDown") next = Math.min(buttons.length - 1, index + columns);
    event.preventDefault();
    const target = buttons[next];
    target?.focus();
    const guid = Number(target?.dataset.itemGuid);
    if (!Number.isFinite(guid)) return;
    if (isVault) { setSelectedVaultGuid(guid); setActionError(null); }
    else selectInventoryItem(guid);
  }

  const items = inventory?.items ?? [];
  const term = inventoryQuery.trim().toLowerCase();
  const visibleItems = sortItems(
    items.filter((item) => (location === "Todo" || item.location === location) && (!term || item.name.toLowerCase().includes(term))),
    inventorySort,
  );
  const locationCount = (name: string) => name === "Todo" ? items.length : items.filter((item) => item.location === name).length;
  const selectedItem = visibleItems.find((item) => item.itemGuid === selectedGuid) ?? null;
  const inventoryStale = Boolean(inventoryError && inventory);

  const vaultItems = vault?.items ?? [];
  const vaultTerm = vaultQuery.trim().toLowerCase();
  const filteredVaultItems = sortItems(vaultItems.filter((item) => !vaultTerm || item.name.toLowerCase().includes(vaultTerm)), vaultSort);
  const vaultTotalPages = Math.max(1, Math.ceil(filteredVaultItems.length / VAULT_PAGE_SIZE));
  const vaultCurrentPage = Math.min(vaultPage, vaultTotalPages);
  const pagedVaultItems = filteredVaultItems.slice((vaultCurrentPage - 1) * VAULT_PAGE_SIZE, vaultCurrentPage * VAULT_PAGE_SIZE);
  const selectedVaultItem = pagedVaultItems.find((item) => item.itemGuid === selectedVaultGuid) ?? null;
  const vaultCapacity = vault?.capacity ?? 0;
  const vaultUsed = vault?.used ?? 0;
  const vaultPercent = vaultCapacity > 0 ? Math.min(100, Math.round((vaultUsed / vaultCapacity) * 100)) : 0;
  const vaultStale = Boolean(vaultError && vault);
  const vaultUnavailable = Boolean(vaultError || vaultLoading && !vault);
  const now = auctions ? Math.max(auctions.now, nowTick) : Math.floor(Date.now() / 1000);
  const marketAuction = auctions?.items.find((item) => item.id === marketAuctionId) ?? null;

  function pendingLabel(itemGuid: number): string | undefined {
    return pendingOps.find((op) => op.itemGuid === itemGuid)?.label;
  }

  function slotLabel(item: InventoryItem): string {
    return item.bag ? `${item.location} · ranura ${item.slot} (bolsa ${item.bag})` : `${item.location} · ranura ${item.slot}`;
  }

  function withdrawLabel(): string {
    if (!selectedCharacter) return "Selecciona un personaje";
    if (selectedCharacter.online) return "Personaje en línea";
    return `Retirar a ${selectedCharacter.name}`;
  }

  const withdrawBusy = Boolean(selectedVaultItem && actionBusy === `withdraw-${selectedVaultItem.itemGuid}`);
  const withdrawPending = Boolean(selectedVaultItem && pendingOps.some((op) => op.itemGuid === selectedVaultItem.itemGuid));
  const withdrawDisabled = actionBusy !== null || withdrawPending || vaultLoading || Boolean(vaultError) || !selectedCharacter || selectedCharacter.online;

  return (
    <div className="section-stack inventory-stack">
      <SectionIntro eyebrow="Economía del reino" title="Inventario y subastas" description="Consulta el inventario del personaje seleccionado y las subastas activas del reino. Fase de solo lectura." />

      <div className="inventory-tabs" role="group" aria-label="Inventario, baúl o Casa de Subastas">
        <button type="button" aria-pressed={tab === "inventory"} className={tab === "inventory" ? "active" : ""} onClick={() => switchTab("inventory")}><Backpack size={16} aria-hidden="true" /> Inventario</button>
        <button type="button" aria-pressed={tab === "vault"} className={tab === "vault" ? "active" : ""} onClick={() => switchTab("vault")}><Archive size={16} aria-hidden="true" /> Baúl de cuenta</button>
        <button type="button" aria-pressed={tab === "auctions"} className={tab === "auctions" ? "active" : ""} onClick={() => switchTab("auctions")}><ShoppingCart size={16} aria-hidden="true" /> Casa de Subastas</button>
      </div>

      {notice && <div className="form-notice" role="status"><Check size={17} aria-hidden="true" /><span>{notice}</span></div>}

      {tab === "inventory" && (
        <>
          {!selectedCharacter ? (
            <Panel><p className="small-muted">Selecciona un personaje en la barra superior para ver su inventario.</p></Panel>
          ) : (
            <div className="inventory-lol inventory-tab-enter">
              <aside className="inventory-browser-panel" aria-label={`Inventario de ${selectedCharacter.name}`}>
                <div className="inventory-browser-head">
                  <div className="inventory-search">
                    <Search size={16} aria-hidden="true" />
                    <input value={inventoryQuery} onChange={(event) => setInventoryQuery(event.target.value)} placeholder="Buscar objeto…" aria-label="Buscar objeto en el inventario" maxLength={80} />
                  </div>
                  <select className="inventory-sort" value={inventorySort} onChange={(event) => setInventorySort(event.target.value as SortKey)} aria-label="Ordenar inventario">
                    {SORTS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                  </select>
                  <Button variant="icon" className="inventory-refresh-button" icon={<RefreshCw size={15} aria-hidden="true" />} loading={inventoryLoading} onClick={() => void loadInventory()} title="Actualizar inventario" aria-label="Actualizar inventario" />
                </div>
                <div className="inventory-browser-body">
                  <nav className="inventory-location-rail" aria-label="Ubicaciones del inventario">
                    {LOCATIONS.map((name) => {
                      const LocationIcon = LOCATION_ICONS[name] ?? Backpack;
                      return (
                        <button key={name} type="button" aria-pressed={location === name} className={location === name ? "active" : ""} title={`${name} (${locationCount(name)})`} aria-label={`${name}, ${locationCount(name)} objetos`} onClick={() => setLocation(name)}>
                          <LocationIcon size={18} aria-hidden="true" />
                          <em>{locationCount(name)}</em>
                        </button>
                      );
                    })}
                  </nav>

                  <div className="inventory-materials">
                    <div className="inventory-materials-title">
                      <span>{location === "Todo" ? "Materiales" : location}</span>
                      <small>{visibleItems.length} {visibleItems.length === 1 ? "objeto" : "objetos"}</small>
                    </div>
                    {inventoryStale && (
                      <div className="inventory-stale" role="status">
                        <span>No se pudo actualizar el inventario. Los datos pueden estar desactualizados.</span>
                        <button type="button" onClick={() => void loadInventory()}>Reintentar</button>
                      </div>
                    )}
                    {!inventory && !inventoryError ? (
                      <>
                        <span className="sr-only" role="status">Cargando inventario…</span>
                        <div className="inventory-skeleton-grid" aria-hidden="true">{Array.from({ length: 12 }).map((_, index) => <span key={index} className="inventory-skeleton-slot" />)}</div>
                      </>
                    ) : inventoryError && !inventory ? (
                      <div className="inventory-empty" role="alert">
                        <span className="inventory-empty-glyph"><AlertTriangle size={26} aria-hidden="true" /></span>
                        <strong>No se pudo cargar el inventario</strong>
                        <p>{inventoryError}</p>
                        <Button variant="quiet" onClick={() => void loadInventory()}>Reintentar</Button>
                      </div>
                    ) : visibleItems.length === 0 ? (
                      <div className="inventory-empty">
                        <span className="inventory-empty-glyph"><Backpack size={26} aria-hidden="true" /></span>
                        <strong>{items.length === 0 ? "Sin objetos" : "No hay objetos con estos filtros"}</strong>
                        <p>{items.length === 0 ? "Este personaje no tiene objetos que mostrar." : "Cambia de ubicación o borra la búsqueda."}</p>
                      </div>
                    ) : (
                      <div className="inventory-slot-grid" role="listbox" aria-label="Ranuras del inventario">
                        {visibleItems.map((item: InventoryItem, index) => (
                          <ItemSlot
                            key={item.itemGuid}
                            item={item}
                            iconUrl={resolveIcon(item)}
                            selected={selectedItem?.itemGuid === item.itemGuid}
                            pendingLabel={pendingLabel(item.itemGuid)}
                            tabIndex={selectedItem ? (selectedItem.itemGuid === item.itemGuid ? 0 : -1) : index === 0 ? 0 : -1}
                            onSelect={() => selectInventoryItem(item.itemGuid)}
                            onKeyDown={(event) => handleSlotKeyDown(event, false)}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                </div>
                <div className="inventory-browser-foot">
                  <span><strong>{selectedCharacter.name}</strong> · {items.length} objetos</span>
                  <span>Solo lectura</span>
                </div>
              </aside>

              <section className={`inventory-stage quality-${selectedItem?.quality ?? 0}${stageFlash ? ` flash-${stageFlash}` : ""}`} aria-label="Detalle del objeto">
                {!selectedItem ? (
                  (!inventory && !inventoryError) ? (
                    <div className="inventory-stage-loading" aria-hidden="true"><span className="inventory-stage-ghost" /></div>
                  ) : (
                    <div className="inventory-stage-empty">
                      <span className="inventory-empty-glyph"><Backpack size={34} aria-hidden="true" /></span>
                      <h3>Selecciona un objeto</h3>
                      <p>Elige una ranura del inventario para ver su detalle, rareza y acciones disponibles.</p>
                    </div>
                  )
                ) : (
                  <div className="inventory-stage-inner" key={selectedItem.itemGuid}>
                    <p className="inventory-stage-kicker">{slotLabel(selectedItem)}</p>
                    <div className="inventory-stage-portrait">
                      {resolveIcon(selectedItem) ? <img src={resolveIcon(selectedItem)!} alt="" /> : <span className="inventory-stage-fallback">{selectedItem.itemLevel > 0 ? selectedItem.itemLevel : selectedItem.itemEntry}</span>}
                    </div>
                    <h3 className="inventory-stage-name">{selectedItem.name}</h3>
                    <p className="inventory-stage-quality">{qualityName(selectedItem.quality)}{selectedItem.itemLevel > 0 ? ` · Nivel de objeto ${selectedItem.itemLevel}` : ""}</p>
                    <dl className="inventory-stage-facts">
                      <div><dt>Cantidad</dt><dd>{selectedItem.count}</dd></div>
                      <div><dt>Ubicación</dt><dd>{slotLabel(selectedItem)}</dd></div>
                      <div><dt>Entrada</dt><dd>#{selectedItem.itemEntry}</dd></div>
                    </dl>
                    {pendingLabel(selectedItem.itemGuid) && <p className="inventory-detail-pending" role="status"><LoaderCircle size={15} className="spin" aria-hidden="true" /> {pendingLabel(selectedItem.itemGuid)} en curso…</p>}
                    {!selectedCharacter.online ? (
                      <div className="inventory-stage-actions">
                        <Button block variant="primary" disabled={actionBusy !== null || Boolean(pendingLabel(selectedItem.itemGuid)) || inventoryStale} loading={actionBusy === `deposit-${selectedItem.itemGuid}`} onClick={() => requestDeposit(selectedItem)}>Guardar en baúl</Button>
                        {transferFor === selectedItem.itemGuid ? (
                          <form className="inventory-transfer-form" onSubmit={(event) => { event.preventDefault(); requestTransfer(selectedItem); }}>
                            <input value={transferTarget} onChange={(event) => setTransferTarget(event.target.value)} placeholder="Personaje destinatario" aria-label="Personaje destinatario" maxLength={40} autoFocus />
                            <div className="inventory-transfer-buttons">
                              <Button type="submit" variant="primary" loading={actionBusy === `transfer-${selectedItem.itemGuid}`} disabled={actionBusy !== null || !transferTarget.trim() || Boolean(pendingLabel(selectedItem.itemGuid)) || inventoryStale}>Confirmar envío</Button>
                              <Button variant="quiet" disabled={actionBusy !== null} onClick={() => { setTransferFor(null); setTransferTarget(""); setActionError(null); }}>Cancelar</Button>
                            </div>
                            <p className="form-hint">Ambos personajes deben estar desconectados del juego.</p>
                          </form>
                        ) : (
                          <Button block disabled={actionBusy !== null || Boolean(pendingLabel(selectedItem.itemGuid)) || inventoryStale} onClick={() => { setTransferFor(selectedItem.itemGuid); setTransferTarget(""); setActionError(null); }}>Enviar a personaje…</Button>
                        )}
                      </div>
                    ) : (
                      <p className="inventory-detail-locked">Desconecta el personaje para mover objetos.</p>
                    )}
                    {actionError && <div className="form-error inventory-inline-error" role="alert"><AlertTriangle size={16} aria-hidden="true" /><span>{actionError}</span></div>}
                  </div>
                )}
              </section>
            </div>
          )}
        </>
      )}

      {tab === "vault" && (
        <>
          {!selectedCharacter || selectedCharacter.online ? (
            <p className="form-hint">Para sacar objetos del baúl, selecciona un personaje desconectado en la barra superior. Los objetos se entregan en su mochila.</p>
          ) : (
            <p className="form-hint">Los objetos se retirarán a <strong>{selectedCharacter.name}</strong>. Debe estar desconectado y tener una ranura libre en la mochila.</p>
          )}
          {vaultStale && (
            <div className="inventory-stale" role="status">
              <span>No se pudo actualizar el baúl. Los objetos mostrados pueden estar desactualizados y el retiro está bloqueado.</span>
              <button type="button" onClick={() => void loadVault()}>Reintentar</button>
            </div>
          )}

          <div className="inventory-lol inventory-tab-enter">
            <aside className="inventory-browser-panel" aria-label="Baúl de cuenta">
              <div className="inventory-browser-head">
                <div className="inventory-search">
                  <Search size={16} aria-hidden="true" />
                  <input value={vaultQuery} onChange={(event) => { setVaultQuery(event.target.value); setVaultPage(1); }} placeholder="Buscar objeto…" aria-label="Buscar objeto en el baúl" maxLength={80} />
                </div>
                <select className="inventory-sort" value={vaultSort} onChange={(event) => { setVaultSort(event.target.value as SortKey); setVaultPage(1); }} aria-label="Ordenar baúl">
                  {SORTS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
                <Button variant="icon" className="inventory-refresh-button" icon={<RefreshCw size={15} aria-hidden="true" />} loading={vaultLoading} onClick={() => void loadVault()} title="Actualizar baúl" aria-label="Actualizar baúl" />
              </div>
              <div className="inventory-browser-body">
                <nav className="inventory-location-rail" aria-label="Ubicaciones del baúl">
                  <button type="button" aria-pressed="true" className="active" title={`Baúl de cuenta (${vaultItems.length})`} aria-label={`Baúl de cuenta, ${vaultItems.length} objetos`}>
                    <Archive size={18} aria-hidden="true" />
                    <em>{vaultItems.length}</em>
                  </button>
                </nav>
                <div className="inventory-materials">
                  <div className="inventory-materials-title">
                    <span>Baúl de cuenta</span>
                    <small>{filteredVaultItems.length} {filteredVaultItems.length === 1 ? "objeto" : "objetos"}</small>
                  </div>
                  {!vault && !vaultError ? (
                    <>
                      <span className="sr-only" role="status">Cargando baúl…</span>
                      <div className="inventory-skeleton-grid" aria-hidden="true">{Array.from({ length: 12 }).map((_, index) => <span key={index} className="inventory-skeleton-slot" />)}</div>
                    </>
                  ) : vaultError && !vault ? (
                    <div className="inventory-empty" role="alert">
                      <span className="inventory-empty-glyph"><AlertTriangle size={26} aria-hidden="true" /></span>
                      <strong>No se pudo cargar el baúl</strong>
                      <p>{vaultError}</p>
                      <Button variant="quiet" onClick={() => void loadVault()}>Reintentar</Button>
                    </div>
                  ) : !vault || vaultItems.length === 0 ? (
                    <div className="inventory-empty">
                      <span className="inventory-empty-glyph"><Archive size={26} aria-hidden="true" /></span>
                      <strong>El baúl está vacío</strong>
                      <p>Guarda objetos desde la pestaña Inventario del personaje.</p>
                      <Button variant="quiet" onClick={() => switchTab("inventory")}>Ir al inventario</Button>
                    </div>
                  ) : filteredVaultItems.length === 0 ? (
                    <div className="inventory-empty">
                      <span className="inventory-empty-glyph"><Search size={26} aria-hidden="true" /></span>
                      <strong>No hay objetos con esa búsqueda</strong>
                      <p>Prueba otro nombre o limpia el buscador.</p>
                      <Button variant="quiet" onClick={() => { setVaultQuery(""); setVaultPage(1); }}>Limpiar búsqueda</Button>
                    </div>
                  ) : (
                    <>
                      <div className="inventory-slot-grid" role="listbox" aria-label="Ranuras del baúl">
                        {pagedVaultItems.map((item, index) => (
                          <ItemSlot
                            key={item.itemGuid}
                            item={item}
                            iconUrl={resolveIcon(item)}
                            selected={selectedVaultItem?.itemGuid === item.itemGuid}
                            pendingLabel={pendingLabel(item.itemGuid)}
                            tabIndex={selectedVaultItem ? (selectedVaultItem.itemGuid === item.itemGuid ? 0 : -1) : index === 0 ? 0 : -1}
                            onSelect={() => { setSelectedVaultGuid(item.itemGuid); setActionError(null); }}
                            onKeyDown={(event) => handleSlotKeyDown(event, true)}
                          />
                        ))}
                      </div>
                      {vaultTotalPages > 1 && (
                        <div className="inventory-pagination">
                          <Button variant="quiet" disabled={vaultCurrentPage <= 1} onClick={() => { setVaultPage(Math.max(1, vaultCurrentPage - 1)); setSelectedVaultGuid(null); }}>Anterior</Button>
                          <span>Página {vaultCurrentPage} de {vaultTotalPages}</span>
                          <Button variant="quiet" disabled={vaultCurrentPage >= vaultTotalPages} onClick={() => { setVaultPage(Math.min(vaultTotalPages, vaultCurrentPage + 1)); setSelectedVaultGuid(null); }}>Siguiente</Button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
              <div className="inventory-browser-foot inventory-capacity" role="progressbar" aria-valuemin={0} aria-valuemax={vaultCapacity} aria-valuenow={vaultUsed} aria-label="Capacidad usada del baúl">
                <span>{vault ? `${vault.used} / ${vault.capacity} objetos` : vaultLoading ? "Cargando…" : "—"}</span>
                <div className={`inventory-capacity-track${vaultPercent >= 85 ? " near-full" : ""}`}><div style={{ transform: `scaleX(${vaultPercent / 100})` }} /></div>
              </div>
            </aside>

            <section className={`inventory-stage quality-${selectedVaultItem?.quality ?? 0}${stageFlash ? ` flash-${stageFlash}` : ""}`} aria-label="Detalle del objeto en el baúl">
              {!selectedVaultItem ? (
                (!vault && !vaultError) ? (
                  <div className="inventory-stage-loading" aria-hidden="true"><span className="inventory-stage-ghost" /></div>
                ) : (
                  <div className="inventory-stage-empty">
                    <span className="inventory-empty-glyph"><Archive size={34} aria-hidden="true" /></span>
                    <h3>Selecciona un objeto</h3>
                    <p>Elige una ranura del baúl para ver su detalle y retirarlo al personaje seleccionado.</p>
                  </div>
                )
              ) : (
                <div className="inventory-stage-inner" key={selectedVaultItem.itemGuid}>
                  <p className="inventory-stage-kicker">Baúl de cuenta · Guardado {storedAtLabel(selectedVaultItem.storedAt)}</p>
                  <div className="inventory-stage-portrait">
                    {resolveIcon(selectedVaultItem) ? <img src={resolveIcon(selectedVaultItem)!} alt="" /> : <span className="inventory-stage-fallback">{selectedVaultItem.itemLevel > 0 ? selectedVaultItem.itemLevel : selectedVaultItem.itemEntry}</span>}
                  </div>
                  <h3 className="inventory-stage-name">{selectedVaultItem.name}</h3>
                  <p className="inventory-stage-quality">{qualityName(selectedVaultItem.quality)}{selectedVaultItem.itemLevel > 0 ? ` · Nivel de objeto ${selectedVaultItem.itemLevel}` : ""}</p>
                  <dl className="inventory-stage-facts">
                    <div><dt>Cantidad</dt><dd>{selectedVaultItem.count}</dd></div>
                    <div><dt>Guardado</dt><dd>{storedAtLabel(selectedVaultItem.storedAt)}</dd></div>
                    <div><dt>Origen</dt><dd>Personaje #{selectedVaultItem.storedByGuid}</dd></div>
                    <div><dt>Entrada</dt><dd>#{selectedVaultItem.itemEntry}</dd></div>
                  </dl>
                  {pendingLabel(selectedVaultItem.itemGuid) && <p className="inventory-detail-pending" role="status"><LoaderCircle size={15} className="spin" aria-hidden="true" /> {pendingLabel(selectedVaultItem.itemGuid)} en curso…</p>}
                  <div className="inventory-stage-actions">
                    <Button block variant="primary" disabled={withdrawDisabled} loading={withdrawBusy} onClick={() => requestWithdraw(selectedVaultItem)}>
                      {withdrawPending ? "Retirando…" : withdrawLabel()}
                    </Button>
                    {selectedCharacter?.online && <p className="inventory-detail-locked">Desconecta el personaje para retirar objetos.</p>}
                    {vaultStale && <p className="inventory-detail-locked">Actualiza el baúl antes de retirar.</p>}
                    {vaultUnavailable && !vaultStale && vaultLoading && !vault && <p className="inventory-detail-locked">Cargando datos del baúl…</p>}
                    {!selectedCharacter && <p className="inventory-detail-locked">Elige un personaje desconectado en la barra superior.</p>}
                  </div>
                  {actionError && <div className="form-error inventory-inline-error" role="alert"><AlertTriangle size={16} aria-hidden="true" /><span>{actionError}</span></div>}
                </div>
              )}
            </section>
          </div>

          {selectedVaultItem && createPortal(
            <div className="inventory-mobile-bar" key={selectedVaultItem.itemGuid} role="region" aria-label="Acción del objeto seleccionado">
              <div className="inventory-mobile-bar-copy">
                <strong>{selectedVaultItem.name}</strong>
                <small>{withdrawPending ? "Retirando…" : withdrawLabel()}</small>
                {actionError && <span className="inventory-mobile-error" role="alert">{actionError}</span>}
              </div>
              <Button variant="primary" disabled={withdrawDisabled} loading={withdrawBusy} onClick={() => requestWithdraw(selectedVaultItem)}>{withdrawPending ? "Retirando…" : "Retirar"}</Button>
            </div>,
            document.body,
          )}
        </>
      )}

      {tab === "auctions" && (
        <>
          <div className="form-notice" role="status"><Coins size={17} aria-hidden="true" /><span>Catálogo de la Casa de Subastas. Pujar y comprar desde el launcher solo se habilita por cuenta en la prueba interna; publicar o cancelar subastas no está disponible.</span></div>
          <Panel className="auction-toolbar-panel">
            <form className="auction-search" onSubmit={handleAuctionSearch}>
              <Search size={17} aria-hidden="true" />
              <input value={auctionQuery} onChange={(event) => setAuctionQuery(event.target.value)} placeholder="Buscar por nombre de objeto…" aria-label="Buscar subastas por objeto" maxLength={80} />
              <Button type="submit" variant="primary" loading={auctionLoading}>Buscar</Button>
              <Button variant="quiet" icon={<RefreshCw size={15} aria-hidden="true" />} loading={auctionLoading} onClick={() => void loadAuctions(searchApplied)}>Actualizar</Button>
            </form>
          </Panel>
          {auctionError && (
            <div className="form-error" role="alert">
              <AlertTriangle size={17} aria-hidden="true" /><span>{auctionError} <button type="button" className="inline-retry" onClick={() => void loadAuctions(searchApplied)}>Reintentar</button></span>
            </div>
          )}
          {!auctions && !auctionError ? (
            <div className="inline-state"><LoaderCircle size={18} className="spin" aria-hidden="true" /> Cargando subastas…</div>
          ) : !auctions ? (
            auctionError ? null : <Panel><p className="small-muted">No hay subastas activas todavía.</p></Panel>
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
      )}

      <ConfirmDialog
        open={Boolean(inventoryConfirm)}
        title={inventoryConfirm?.kind === "deposit" ? "Guardar objeto en el baúl" : inventoryConfirm?.kind === "transfer" ? "Transferir objeto a otro personaje" : "Retirar objeto del baúl"}
        eyebrow="Inventario y baúl"
        icon={<Archive size={23} aria-hidden="true" />}
        tone={inventoryConfirm?.kind === "transfer" ? "danger" : "default"}
        confirmLabel={inventoryConfirm?.kind === "deposit" ? "Guardar en baúl" : inventoryConfirm?.kind === "transfer" ? "Transferir objeto" : "Retirar al personaje"}
        cancelLabel="Volver"
        busy={actionBusy !== null}
        onCancel={() => { if (actionBusy === null) setInventoryConfirm(null); }}
        onConfirm={() => void executeInventoryConfirm()}
      >
        {inventoryConfirm?.kind === "deposit" && (
          <>
            <p>Vas a guardar <strong>{inventoryConfirm.item.name}</strong> en el baúl compartido de la cuenta.</p>
            <div className="confirm-summary">
              <div className="confirm-summary-line"><span>Sale del inventario de</span><strong>{selectedCharacter?.name ?? "—"}</strong></div>
              <div className="confirm-summary-line"><span>Cantidad</span><strong>{inventoryConfirm.item.count}</strong></div>
            </div>
            <p className="confirm-note">El objeto dejará de estar disponible para ese personaje hasta que lo retires del baúl.</p>
          </>
        )}
        {inventoryConfirm?.kind === "transfer" && (
          <>
            <p>Vas a transferir <strong>{inventoryConfirm.item.name}</strong> de <strong>{selectedCharacter?.name ?? "tu personaje"}</strong> a <strong>{inventoryConfirm.target}</strong>.</p>
            <div className="confirm-summary">
              <div className="confirm-summary-line"><span>Destinatario</span><strong>{inventoryConfirm.target}</strong></div>
              <div className="confirm-summary-line"><span>Cantidad</span><strong>{inventoryConfirm.item.count}</strong></div>
              <div className="confirm-summary-line"><span>Comisión</span><strong>La vigente en el servidor</strong></div>
            </div>
            <p className="confirm-warning"><AlertTriangle size={16} aria-hidden="true" style={{ flex: "none", marginTop: 2 }} /><span>Comprueba el nombre del destinatario: el traspaso es definitivo y ambos personajes deben estar desconectados. Se cobrará la comisión configurada al confirmar.</span></p>
          </>
        )}
        {inventoryConfirm?.kind === "withdraw" && (
          <>
            <p>Vas a retirar <strong>{inventoryConfirm.item.name}</strong> del baúl y entregarlo en la mochila de <strong>{selectedCharacter?.name ?? "tu personaje"}</strong>.</p>
            <div className="confirm-summary">
              <div className="confirm-summary-line"><span>Destinatario</span><strong>{selectedCharacter?.name ?? "—"}</strong></div>
              <div className="confirm-summary-line"><span>Cantidad</span><strong>{inventoryConfirm.item.count}</strong></div>
            </div>
            <p className="confirm-note">El personaje debe estar desconectado y tener una ranura libre en la mochila. Si la entrega falla, el objeto permanecerá en el baúl.</p>
          </>
        )}
      </ConfirmDialog>
    </div>
  );
}
