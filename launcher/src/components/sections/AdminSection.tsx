import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from "react";
import QRCode from "qrcode";
import {
  Activity, AlertTriangle, BarChart3, Check, ClipboardList, Coins, KeyRound, LoaderCircle, LockKeyhole,
  Plus, RefreshCw, RotateCcw, Save, Settings, ShieldCheck, ShoppingBag, Trash2, X, XCircle,
} from "lucide-react";
import type { AdminDashboard, AdminPermissions, AdminSettings, EconomySettings, PasswordResetCode, ShopItem, ShopOrder } from "../../types";
import {
  adminBulkCatalog, adminCancelOrder, adminDeleteCatalogItem, adminEnroll, getAdminCatalog, getAdminDashboard,
  getAdminOrders, getAdminSettings, adminRenameCategory, adminRetryOrder, saveAdminCatalogItem, saveAdminSettings, adminUnlock, generatePasswordResetCode,
  economyIconUrl, getAdminEconomySettings, getEconomyOverview, saveAdminEconomySettings, uploadAdminEconomyIcon,
} from "../../api";
import { errorMessage, focCentiToInput, focInputToCenti, formatFoc, formatMoney } from "../../utils/format";
import { SectionIntro } from "../ui/SectionIntro";
import { Panel } from "../ui/Panel";
import { Button } from "../ui/Button";
import { MoneyAmount } from "../ui/MoneyAmount";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { OrderPrice, ShopPrice } from "../shop/ShopPrice";

interface AdminSectionProps {
  apiUrl: string;
  token: string;
  permissions: AdminPermissions | null;
  permissionsLoading?: boolean;
  permissionsError?: string | null;
  onRefreshPermissions: () => void;
}

type AdminTab = "dashboard" | "catalog" | "orders" | "settings";
type OrderFilter = "all" | "pending" | "failed" | "completed";

interface AdminForm {
  editing: boolean;
  sku: string;
  kind: string;
  name: string;
  description: string;
  category: string;
  icon: string;
  priceGold: string;
  allowGold: boolean;
  allowFoc: boolean;
  refId: string;
  quantity: string;
  enabled: boolean;
  sortOrder: string;
  level: string;
  riding: string;
  raceMask: string;
  classMask: string;
  profSkill: string;
  profRank: string;
  reqKind: string;
  reqIds: string;
  reqLabel: string;
}

const EMPTY_FORM: AdminForm = {
  editing: false, sku: "", kind: "mount", name: "", description: "", category: "Monturas", icon: "mount",
  priceGold: "100", allowGold: true, allowFoc: false, refId: "", quantity: "1", enabled: true, sortOrder: "0",
  level: "0", riding: "0", raceMask: "0", classMask: "0", profSkill: "0", profRank: "0", reqKind: "none", reqIds: "", reqLabel: "",
};

type AdminConfirm =
  | { kind: "delete"; name: string; sku: string }
  | { kind: "cancel"; order: ShopOrder }
  | { kind: "retry"; order: ShopOrder }
  | { kind: "bulk"; enabled: boolean; count: number };

const ORDER_FILTERS: Array<{ value: OrderFilter; label: string }> = [
  { value: "all", label: "Todos" }, { value: "pending", label: "Pendientes" },
  { value: "failed", label: "Fallidos" }, { value: "completed", label: "Completados" },
];

const ORDER_STATUS_LABEL: Record<string, string> = {
  pending: "Pendiente",
  processing: "Procesando",
  completed: "Completado",
  failed: "Fallido",
};

function matchesOrderFilter(order: ShopOrder, filter: OrderFilter): boolean {
  if (filter === "all") return true;
  if (filter === "pending") return order.status === "pending" || order.status === "processing";
  return order.status === filter;
}

function orderStatusLabel(status: string): string {
  return ORDER_STATUS_LABEL[status] ?? status;
}

function formFromItem(item: ShopItem): AdminForm {
  const req = item.requirements;
  return {
    editing: true, sku: item.sku, kind: item.kind, name: item.name, description: item.description || "", category: item.category, icon: item.icon,
    priceGold: copperToGoldText(item.priceCopper), allowGold: item.allowGold, allowFoc: item.allowFoc,
    refId: String(item.refId), quantity: String(item.quantity),
    enabled: item.enabled, sortOrder: String(item.sortOrder), level: String(req.level), riding: String(req.riding),
    raceMask: String(req.raceMask), classMask: String(req.classMask), profSkill: String(req.profSkill), profRank: String(req.profRank),
    reqKind: req.reqKind || "none", reqIds: (req.reqIds || []).join(", "), reqLabel: req.reqLabel || "",
  };
}

function numberOrZero(value: string): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.floor(parsed)) : 0;
}

/** Convierte oro escrito con hasta 4 decimales a cobre exacto; null si no es válido. */
function goldTextToCopper(raw: string, maxCopper: number): number | null {
  const normalized = raw.trim().replace(",", ".");
  if (!/^\d+(\.\d{1,4})?$/.test(normalized)) return null;
  const [whole, fraction = ""] = normalized.split(".");
  const copper = Number(whole + fraction.padEnd(4, "0"));
  return Number.isSafeInteger(copper) && copper >= 0 && copper <= maxCopper ? copper : null;
}

/** Muestra el cobre sin perder precisión al editar; 1 cobre se ve 0.0001 oro. */
function copperToGoldText(copper: number): string {
  const safe = Number.isFinite(copper) ? Math.max(0, Math.round(copper)) : 0;
  const whole = Math.floor(safe / 10000);
  const fraction = String(safe % 10000).padStart(4, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : String(whole);
}

function formatDate(value: string | null): string {
  if (!value) return "—";
  try { return new Date(value).toLocaleString("es", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }); } catch { return value; }
}

/** Panel de administración: resumen, catálogo, pedidos, ajustes y 2FA. */
export function AdminSection({ apiUrl, token, permissions, permissionsLoading = false, permissionsError = null, onRefreshPermissions }: AdminSectionProps) {
  const [password, setPassword] = useState("");
  const [enrollmentCode, setEnrollmentCode] = useState("");
  const [totp, setTotp] = useState("");
  const [enrollData, setEnrollData] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<AdminTab>("dashboard");
  const [catalog, setCatalog] = useState<ShopItem[]>([]);
  const [orders, setOrders] = useState<ShopOrder[]>([]);
  const [dashboard, setDashboard] = useState<AdminDashboard | null>(null);
  const [settings, setSettings] = useState<AdminSettings | null>(null);
  const [dataLoading, setDataLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [form, setForm] = useState<AdminForm | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [formMessage, setFormMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [selectedSkus, setSelectedSkus] = useState<Set<string>>(new Set());
  const [orderFilter, setOrderFilter] = useState<OrderFilter>("all");
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [categoryFrom, setCategoryFrom] = useState("");
  const [categoryTo, setCategoryTo] = useState("");
  const [resetUsername, setResetUsername] = useState("");
  const [resetCodeData, setResetCodeData] = useState<PasswordResetCode | null>(null);
  const [resetCodeBusy, setResetCodeBusy] = useState(false);
  const [economySettings, setEconomySettings] = useState<EconomySettings | null>(null);
  const [economyIconPreview, setEconomyIconPreview] = useState<string | null>(null);
  const [economyBuyGold, setEconomyBuyGold] = useState("");
  const [economySellGold, setEconomySellGold] = useState("");
  const [economyVaultCapacity, setEconomyVaultCapacity] = useState(40);
  const [economyTransferFeeGold, setEconomyTransferFeeGold] = useState("0.5");
  const [economyGoldSendFeeGold, setEconomyGoldSendFeeGold] = useState("0.005");
  const [economyMinFoc, setEconomyMinFoc] = useState("1.00");
  const [economyMaxFoc, setEconomyMaxFoc] = useState("1000.00");
  const [economyBusy, setEconomyBusy] = useState(false);
  const [confirmRequest, setConfirmRequest] = useState<AdminConfirm | null>(null);
  const [adminExpiresAt, setAdminExpiresAt] = useState<number | null>(null);
  const [adminRemaining, setAdminRemaining] = useState(0);
  const [lockReason, setLockReason] = useState<string | null>(null);

  useEffect(() => {
    if (!enrollData) { setQrDataUrl(null); return; }
    let active = true;
    void QRCode.toDataURL(enrollData.otpauthUri, { width: 220, margin: 2, color: { dark: "#06101a", light: "#f4e6c8" } })
      .then((data) => { if (active) setQrDataUrl(data); })
      .catch(() => { if (active) setQrDataUrl(null); });
    return () => { active = false; };
  }, [enrollData]);

  const loadAdminData = useCallback(async (adminKey: string) => {
    setDataLoading(true);
    setError(null);
    try {
      const [items, orderList, dash, currentSettings, currentEconomy, economyOverview] = await Promise.all([
        getAdminCatalog(apiUrl, token, adminKey),
        getAdminOrders(apiUrl, token, adminKey),
        getAdminDashboard(apiUrl, token, adminKey),
        getAdminSettings(apiUrl, token, adminKey),
        getAdminEconomySettings(apiUrl, token, adminKey),
        getEconomyOverview(apiUrl, token),
      ]);
      setCatalog(items);
      setOrders(orderList);
      setDashboard(dash);
      setSettings(currentSettings);
      setEconomySettings(currentEconomy);
      setEconomyBuyGold(String(currentEconomy.buyRateCopper / 10000));
      setEconomySellGold(String(currentEconomy.sellRateCopper / 10000));
      setEconomyVaultCapacity(currentEconomy.vaultCapacity);
      setEconomyTransferFeeGold(String(currentEconomy.itemTransferFeeCopper / 10000));
      setEconomyGoldSendFeeGold(String(currentEconomy.goldSendFeeCopper / 10000));
      setEconomyMinFoc(focCentiToInput(Math.round(currentEconomy.minFoc * 100)));
      setEconomyMaxFoc(focCentiToInput(Math.round(currentEconomy.maxFocPerOp * 100)));
      setEconomyIconPreview(economyIconUrl(apiUrl, economyOverview.iconUrl));
    } catch (loadError) {
      setError(errorMessage(loadError));
    } finally {
      setDataLoading(false);
    }
  }, [apiUrl, token]);

  useEffect(() => {
    if (adminToken) void loadAdminData(adminToken);
  }, [adminToken, loadAdminData]);

  useEffect(() => {
    if (!adminToken || !adminExpiresAt) { setAdminRemaining(0); return; }
    const tick = () => {
      const left = Math.max(0, adminExpiresAt - Date.now());
      setAdminRemaining(left);
      if (left <= 0) lockPanel("La sesión administrativa caducó. Vuelve a verificarte para continuar.");
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [adminToken, adminExpiresAt]);

  async function handleEnroll() {
    setError(null); setBusy(true);
    try {
      const result = await adminEnroll(apiUrl, token, password, enrollmentCode.trim());
      setEnrollData(result);
      setTotp("");
      onRefreshPermissions();
    } catch (enrollError) {
      setError(errorMessage(enrollError));
    } finally {
      setBusy(false);
    }
  }

  async function handleUnlock() {
    setError(null); setBusy(true);
    try {
      const result = await adminUnlock(apiUrl, token, password, totp.trim());
      setLockReason(null);
      setAdminToken(result.adminToken);
      setAdminExpiresAt(result.expiresAt * 1000);
      setPassword("");
      setEnrollmentCode("");
      setTotp("");
      setEnrollData(null);
    } catch (unlockError) {
      setError(errorMessage(unlockError));
    } finally {
      setBusy(false);
    }
  }

  async function handleAccessSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!permissions || busy) return;
    if (!password) return;
    if (permissions.totpEnrolled || enrollData) {
      if (totp.length === 6) await handleUnlock();
    } else {
      await handleEnroll();
    }
  }

  function lockPanel(reason?: string) {
    setLockReason(reason ?? null);
    setAdminToken(null);
    setAdminExpiresAt(null);
    setAdminRemaining(0);
    setPassword("");
    setEnrollmentCode("");
    setTotp("");
    setEnrollData(null);
    setQrDataUrl(null);
    setCatalog([]);
    setOrders([]);
    setDashboard(null);
    setSettings(null);
    setDataLoading(false);
    setForm(null);
    setFormError(null);
    setFormMessage(null);
    setSaving(false);
    setError(null);
    setNotice(null);
    setActionBusy(null);
    setSelectedSkus(new Set());
    setSearch("");
    setOrderFilter("all");
    setCategoryFrom("");
    setCategoryTo("");
    setResetUsername("");
    setResetCodeData(null);
    setResetCodeBusy(false);
    setEconomySettings(null);
    setEconomyIconPreview(null);
    setEconomyBuyGold("");
    setEconomySellGold("");
    setEconomyVaultCapacity(40);
    setEconomyTransferFeeGold("0.5");
    setEconomyGoldSendFeeGold("0.005");
    setEconomyMinFoc("1.00");
    setEconomyMaxFoc("1000.00");
    setEconomyBusy(false);
    setConfirmRequest(null);
    setTab("dashboard");
  }

  function remainingLabel(ms: number): string {
    const total = Math.max(0, Math.ceil(ms / 1000));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
  }

  function startNew() {
    setForm({ ...EMPTY_FORM });
    setFormError(null);
    setFormMessage(null);
  }

  function startEdit(item: ShopItem) {
    setForm(formFromItem(item));
    setFormError(null);
    setFormMessage(null);
  }

  async function handleSave() {
    if (!form || !adminToken || saving) return;
    setFormError(null); setFormMessage(null);
    const sku = form.sku.trim().toLowerCase();
    if (!/^[a-z0-9_-]{3,64}$/.test(sku)) { setFormError("El SKU debe tener 3–64 caracteres: minúsculas, números, guion o guion bajo."); return; }
    if (form.name.trim().length < 2) { setFormError("Escribe un nombre para el producto."); return; }
    const priceCopper = goldTextToCopper(form.priceGold, 4_000_000_000);
    if (priceCopper === null) { setFormError("El precio en oro no es válido: usa como máximo 4 decimales y hasta 400.000 de oro."); return; }
    if (!form.refId.trim() || !Number.isInteger(Number(form.refId)) || Number(form.refId) < 1) { setFormError("Indica el ID de hechizo (montura) o de item (correo)."); return; }
    if (!form.allowGold && !form.allowFoc) { setFormError("Selecciona al menos una moneda de pago: oro, FOC o ambas."); return; }
    if (form.kind !== "mount") {
      const qty = Number(form.quantity);
      if (!form.quantity.trim() || !Number.isInteger(qty) || qty < 1 || qty > 200) { setFormError("La cantidad debe ser un entero entre 1 y 200."); return; }
    }
    const payload = {
      sku, kind: form.kind, name: form.name.trim(), description: form.description.trim() || null, category: form.category.trim() || "Monturas",
      icon: form.icon.trim() || (form.kind === "mount" ? "mount" : "item"), priceCopper, allowGold: form.allowGold, allowFoc: form.allowFoc, refId: numberOrZero(form.refId),
      quantity: numberOrZero(form.quantity) || 1, enabled: form.enabled, sortOrder: numberOrZero(form.sortOrder),
      requirements: {
        level: numberOrZero(form.level), riding: numberOrZero(form.riding), raceMask: numberOrZero(form.raceMask), classMask: numberOrZero(form.classMask),
        profSkill: numberOrZero(form.profSkill), profRank: numberOrZero(form.profRank), reqKind: form.reqKind,
        reqIds: form.reqIds.split(",").map((value) => Number(value.trim())).filter((value) => Number.isFinite(value) && value > 0),
        reqLabel: form.reqLabel.trim(),
      },
    };
    setSaving(true);
    try {
      await saveAdminCatalogItem(apiUrl, token, adminToken, payload);
      setFormMessage(form.editing ? "Producto actualizado." : "Producto creado.");
      setForm({ ...form, sku, editing: true });
      await loadAdminData(adminToken);
    } catch (saveError) {
      setFormError(errorMessage(saveError));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(targetSku?: string) {
    if (!form || !adminToken || saving) return;
    setFormError(null);
    setSaving(true);
    try {
      const result = await adminDeleteCatalogItem(apiUrl, token, adminToken, targetSku ?? form.sku);
      setForm(null);
      setNotice(result.message);
      await loadAdminData(adminToken);
    } catch (deleteError) {
      setFormError(errorMessage(deleteError));
    } finally {
      setSaving(false);
    }
  }

  async function handleBulk(enabled: boolean) {
    if (!adminToken || selectedSkus.size === 0) return;
    setActionBusy(enabled ? "bulk-on" : "bulk-off");
    try {
      const result = await adminBulkCatalog(apiUrl, token, adminToken, Array.from(selectedSkus), enabled);
      setNotice(result.message);
      setSelectedSkus(new Set());
      await loadAdminData(adminToken);
    } catch (bulkError) {
      setError(errorMessage(bulkError));
    } finally { setActionBusy(null); }
  }

  async function handleOrderAction(order: ShopOrder, action: "retry" | "cancel") {
    if (!adminToken) return;
    setActionBusy(`order-${order.id}`); setError(null); setNotice(null);
    try {
      const result = action === "retry" ? await adminRetryOrder(apiUrl, token, adminToken, order.id) : await adminCancelOrder(apiUrl, token, adminToken, order.id);
      setNotice(result.message);
      await loadAdminData(adminToken);
    } catch (actionError) {
      setError(errorMessage(actionError));
    } finally { setActionBusy(null); }
  }

  async function handleSettingsSave() {
    if (!adminToken || !settings) return;
    setSaving(true); setError(null); setNotice(null);
    try {
      const saved = await saveAdminSettings(apiUrl, token, adminToken, settings);
      setSettings(saved);
      setNotice(saved.enabled ? "Tienda activada y correo guardado." : "Tienda en mantenimiento; los nuevos pedidos serán rechazados.");
      await loadAdminData(adminToken);
    } catch (settingsError) {
      setError(errorMessage(settingsError));
    } finally { setSaving(false); }
  }

  async function handleRenameCategory() {
    if (!adminToken || !categoryFrom.trim() || !categoryTo.trim()) return;
    setSaving(true); setError(null); setNotice(null);
    try {
      const result = await adminRenameCategory(apiUrl, token, adminToken, categoryFrom.trim(), categoryTo.trim());
      setNotice(result.message);
      setCategoryFrom(""); setCategoryTo("");
      await loadAdminData(adminToken);
    } catch (renameError) {
      setError(errorMessage(renameError));
    } finally { setSaving(false); }
  }

  async function handleGenerateResetCode() {
    if (!adminToken || !resetUsername.trim()) return;
    setResetCodeBusy(true); setError(null); setNotice(null); setResetCodeData(null);
    try {
      setResetCodeData(await generatePasswordResetCode(apiUrl, token, adminToken, resetUsername.trim()));
    } catch (resetError) {
      setError(errorMessage(resetError));
    } finally { setResetCodeBusy(false); }
  }

  async function handleSaveEconomy() {
    if (!adminToken || !economySettings || economyBusy) return;
    const minCenti = focInputToCenti(economyMinFoc);
    const maxCenti = focInputToCenti(economyMaxFoc);
    if (minCenti === null || minCenti <= 0 || maxCenti === null || maxCenti < minCenti || maxCenti > 100_000_000_000) {
      setError("Los límites FOC no son válidos: usa hasta dos decimales, un mínimo mayor que cero y un máximo no inferior al mínimo.");
      return;
    }
    const buyRateCopper = goldTextToCopper(economyBuyGold, 1_000_000_000_000);
    const sellRateCopper = goldTextToCopper(economySellGold, 1_000_000_000_000);
    const transferFeeCopper = goldTextToCopper(economyTransferFeeGold, 1_000_000_000);
    const sendFeeCopper = goldTextToCopper(economyGoldSendFeeGold, 1_000_000_000);
    if (buyRateCopper === null || buyRateCopper <= 0 || sellRateCopper === null || sellRateCopper <= 0 || sellRateCopper > buyRateCopper) {
      setError("Las tasas de cambio deben ser mayores que cero y la de venta no puede superar la de compra.");
      return;
    }
    if (transferFeeCopper === null || sendFeeCopper === null) {
      setError("Las comisiones deben ser importes válidos (hasta 4 decimales de oro y 100.000 de oro como máximo).");
      return;
    }
    if (!Number.isInteger(economyVaultCapacity) || economyVaultCapacity < 1 || economyVaultCapacity > 500) {
      setError("La capacidad del baúl debe ser un entero entre 1 y 500.");
      return;
    }
    if (!economySettings.name.trim() || economySettings.name.trim().length > 12) {
      setError("El nombre de la moneda debe tener entre 1 y 12 caracteres.");
      return;
    }
    setEconomyBusy(true); setError(null); setNotice(null);
    try {
      const saved = await saveAdminEconomySettings(apiUrl, token, adminToken, {
        enabled: economySettings.enabled,
        name: economySettings.name.trim(),
        buyRateCopper,
        sellRateCopper,
        minFoc: minCenti / 100,
        maxFocPerOp: maxCenti / 100,
        vaultCapacity: economyVaultCapacity,
        itemTransferFeeCopper: transferFeeCopper,
        goldSendFeeCopper: sendFeeCopper,
      });
      setEconomySettings(saved);
      setEconomyBuyGold(copperToGoldText(saved.buyRateCopper));
      setEconomySellGold(copperToGoldText(saved.sellRateCopper));
      setEconomyVaultCapacity(saved.vaultCapacity);
      setEconomyTransferFeeGold(copperToGoldText(saved.itemTransferFeeCopper));
      setEconomyGoldSendFeeGold(copperToGoldText(saved.goldSendFeeCopper));
      setEconomyMinFoc(focCentiToInput(Math.round(saved.minFoc * 100)));
      setEconomyMaxFoc(focCentiToInput(Math.round(saved.maxFocPerOp * 100)));
      setNotice("Ajustes de economía FOC guardados.");
      await loadAdminData(adminToken);
    } catch (economyError) {
      setError(errorMessage(economyError));
    } finally { setEconomyBusy(false); }
  }

  async function executeConfirm() {
    const request = confirmRequest;
    if (!request) return;
    try {
      if (request.kind === "delete") await handleDelete(request.sku);
      else if (request.kind === "cancel") await handleOrderAction(request.order, "cancel");
      else if (request.kind === "retry") await handleOrderAction(request.order, "retry");
      else await handleBulk(request.enabled);
    } finally {
      setConfirmRequest(null);
    }
  }

  async function handleEconomyIcon(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !adminToken) return;
    if (file.type !== "image/png" || file.size > 512 * 1024) {
      setError("El icono debe ser un archivo PNG de menos de 512 KB.");
      return;
    }
    setEconomyBusy(true); setError(null); setNotice(null);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("No se pudo leer el archivo."));
        reader.readAsDataURL(file);
      });
      const result = await uploadAdminEconomyIcon(apiUrl, token, adminToken, dataUrl);
      setEconomyIconPreview(economyIconUrl(apiUrl, result.iconUrl));
      setNotice("Icono FOC actualizado.");
    } catch (iconError) {
      setError(errorMessage(iconError));
    } finally { setEconomyBusy(false); }
  }

  function toggleSelected(sku: string) {
    setSelectedSkus((current) => {
      const next = new Set(current);
      if (next.has(sku)) next.delete(sku); else next.add(sku);
      return next;
    });
  }

  const visibleCatalog = useMemo(() => catalog.filter((item) => {
    const term = search.trim().toLowerCase();
    return !term || item.name.toLowerCase().includes(term) || item.sku.toLowerCase().includes(term) || item.category.toLowerCase().includes(term);
  }), [catalog, search]);

  const visibleOrders = useMemo(() => orders.filter((order) => matchesOrderFilter(order, orderFilter)), [orders, orderFilter]);
  const catalogFocName = economySettings?.name || "FOC";
  const previewPriceCopper = form ? goldTextToCopper(form.priceGold, 4_000_000_000) : null;
  const previewFocCenti = form && economySettings && previewPriceCopper !== null && economySettings.buyRateCopper > 0
    ? Math.ceil((previewPriceCopper * 100) / economySettings.buyRateCopper)
    : 0;

  /* ----------------------------- Puerta de acceso ------------------------- */
  if (!adminToken) {
    return (
      <div className="section-stack">
        <SectionIntro eyebrow="Administración del reino" title="Panel de administración" description="Gestiona el catálogo de la tienda y revisa los pedidos del reino. El acceso requiere una cuenta con permisos de administrador y verificación en dos pasos." />
        <Panel className="admin-lock-card">
          <div className="admin-lock-heading">
            <span className="admin-lock-icon"><ShieldCheck size={28} aria-hidden="true" /></span>
            <div>
              <h3>{permissionsLoading ? "Comprobando permisos…" : permissionsError ? "No se pudieron comprobar los permisos" : permissions?.isAdmin ? "Verificación de administrador" : "Acceso restringido"}</h3>
              <p>{permissionsLoading ? "Consultando tu nivel de acceso al panel del reino." : permissionsError ? "Reintenta la comprobación antes de asumir que la cuenta no es administradora." : permissions?.isAdmin ? "Introduce tu contraseña y el código de tu aplicación de autenticación. La sesión administrativa caduca a los 15 minutos." : "Esta cuenta no tiene el nivel de administrador requerido. Si crees que es un error, comprueba tu nivel GM en el servidor."}</p>
            </div>
          </div>
          {lockReason && <div className="form-error" role="alert"><AlertTriangle size={17} aria-hidden="true" /><span>{lockReason}</span></div>}
          {permissionsLoading ? (
            <div className="inline-state"><LoaderCircle size={18} className="spin" aria-hidden="true" /> Comprobando permisos…</div>
          ) : permissionsError ? (
            <div className="form-error" role="alert"><AlertTriangle size={17} aria-hidden="true" /><span>{permissionsError} <button type="button" className="inline-retry" onClick={onRefreshPermissions}>Reintentar</button></span></div>
          ) : !permissions?.isAdmin ? (
            <div className="form-hint">Nivel mínimo requerido: GM {permissions?.minGmlevel ?? 3}.</div>
          ) : (
            <form className="admin-unlock-form" onSubmit={(event) => void handleAccessSubmit(event)}>
              <label className="admin-field">
                <span>Contraseña de la cuenta</span>
                <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" placeholder="Tu contraseña del juego" />
              </label>
              {!permissions.totpEnrolled && !enrollData && (
                <>
                  <label className="admin-field">
                    <span>Código de inscripción 2FA <small>Lo genera el administrador del VPS en ADMIN_ENROLLMENT_CODE</small></span>
                    <input type="password" value={enrollmentCode} onChange={(event) => setEnrollmentCode(event.target.value)} autoComplete="off" placeholder="Código de un solo uso del servidor" />
                  </label>
                  <Button type="submit" variant="primary" icon={<KeyRound size={17} aria-hidden="true" />} loading={busy} disabled={!password}>Generar mi 2FA</Button>
                </>
              )}
              {(permissions.totpEnrolled || enrollData) && (
                <>
                  {enrollData && (
                    <div className="admin-enroll-box">
                      <p className="small-muted">Escanea este código con Google Authenticator, Authy o 1Password. Después introduce el código de 6 dígitos para confirmar que ya funciona.</p>
                      {qrDataUrl && <img className="admin-qr" src={qrDataUrl} alt="Código QR para configurar 2FA" />}
                      <p className="admin-secret">Clave manual: <span className="inline-code">{enrollData.secret}</span></p>
                    </div>
                  )}
                  <label className="admin-field">
                    <span>Código de autenticación (6 dígitos)</span>
                    <input inputMode="numeric" maxLength={6} value={totp} onChange={(event) => setTotp(event.target.value.replace(/\D/g, ""))} autoComplete="one-time-code" placeholder="123456" />
                  </label>
                  <Button type="submit" variant="primary" icon={<LockKeyhole size={17} aria-hidden="true" />} loading={busy} disabled={totp.length !== 6}>Desbloquear panel</Button>
                </>
              )}
              {error && <div className="form-error" role="alert"><AlertTriangle size={17} aria-hidden="true" /><span>{error}</span></div>}
              <p className="form-hint">La verificación exige GM {permissions.minGmlevel} o superior, contraseña correcta y un código TOTP válido. Los intentos fallidos se bloquean temporalmente.</p>
            </form>
          )}
        </Panel>
      </div>
    );
  }

  /* ------------------------------ Panel desbloqueado ---------------------- */
  return (
    <div className="section-stack admin-stack">
      <SectionIntro eyebrow="Administración del reino" title="Panel de administración" description="Resumen del reino, catálogo, pedidos, ajustes y auditoría." />
      <Panel className="admin-session-bar">
        <div className="admin-session-info"><ShieldCheck size={18} aria-hidden="true" /><span>Sesión administrativa activa · caduca en {remainingLabel(adminRemaining || 15 * 60 * 1000)}</span></div>
        <div className="admin-session-actions">
          <Button variant="icon" icon={<RefreshCw size={17} className={dataLoading ? "spin" : ""} aria-hidden="true" />} onClick={() => adminToken && void loadAdminData(adminToken)} title="Actualizar datos" aria-label="Actualizar datos de administración" loading={dataLoading} />
          <Button variant="quiet" icon={<LockKeyhole size={15} aria-hidden="true" />} onClick={() => lockPanel()}>Bloquear panel</Button>
        </div>
      </Panel>
      <div className="admin-tabs" role="group" aria-label="Secciones de administración">
        <button type="button" aria-pressed={tab === "dashboard"} className={tab === "dashboard" ? "active" : ""} onClick={() => setTab("dashboard")}><BarChart3 size={15} aria-hidden="true" /> Resumen</button>
        <button type="button" aria-pressed={tab === "catalog"} className={tab === "catalog" ? "active" : ""} onClick={() => setTab("catalog")}><ShoppingBag size={15} aria-hidden="true" /> Catálogo</button>
        <button type="button" aria-pressed={tab === "orders"} className={tab === "orders" ? "active" : ""} onClick={() => setTab("orders")}><ClipboardList size={15} aria-hidden="true" /> Pedidos {orders.filter((order) => order.status === "failed").length > 0 && <span className="admin-badge">{orders.filter((order) => order.status === "failed").length}</span>}</button>
        <button type="button" aria-pressed={tab === "settings"} className={tab === "settings" ? "active" : ""} onClick={() => setTab("settings")}><Settings size={15} aria-hidden="true" /> Ajustes</button>
      </div>
      {error && <div className="form-error" role="alert"><AlertTriangle size={17} aria-hidden="true" /><span>{error}</span></div>}
      {notice && <div className="form-notice" role="status"><Check size={17} aria-hidden="true" /><span>{notice}</span></div>}

      {tab === "dashboard" && (
        <div className="admin-dashboard">
          {!dashboard && dataLoading ? <div className="inline-state"><LoaderCircle size={18} className="spin" aria-hidden="true" /> Cargando resumen…</div> : !dashboard ? <p className="small-muted">No se pudo cargar el resumen. Usa «Actualizar datos» para reintentar.</p> : (
            <>
              <div className="admin-stat-grid">
                <div className="admin-stat-card"><span className="admin-stat-icon"><ShoppingBag size={18} aria-hidden="true" /></span><div><small>Catálogo</small><strong>{dashboard.catalogEnabled} <em>/ {dashboard.catalogTotal}</em></strong><span>activos / totales</span></div></div>
                <div className="admin-stat-card"><span className="admin-stat-icon"><Activity size={18} aria-hidden="true" /></span><div><small>Pedidos completados</small><strong>{dashboard.ordersCompleted}</strong><span>histórico</span></div></div>
                <div className="admin-stat-card warning"><span className="admin-stat-icon"><RotateCcw size={18} aria-hidden="true" /></span><div><small>Pendientes</small><strong>{dashboard.ordersPending}</strong><span>en cola</span></div></div>
                <div className={`admin-stat-card ${dashboard.ordersFailed > 0 ? "danger" : ""}`}><span className="admin-stat-icon"><XCircle size={18} aria-hidden="true" /></span><div><small>Fallidos</small><strong>{dashboard.ordersFailed}</strong><span>requieren revisión</span></div></div>
                <div className="admin-stat-card gold"><span className="admin-stat-icon"><Coins size={18} aria-hidden="true" /></span><div><small>Oro gastado</small><strong className="admin-money"><MoneyAmount copper={dashboard.revenueCopper} compact /></strong><span>pedidos completados</span></div></div>
                <div className="admin-stat-card gold"><span className="admin-stat-icon"><Coins size={18} aria-hidden="true" /></span><div><small>{economySettings?.name || "FOC"} gastados</small><strong className="admin-money">{formatFoc(dashboard.revenueFoc, 2)} <em>{economySettings?.name || "FOC"}</em></strong><span>pedidos completados</span></div></div>
                <div className={`admin-stat-card ${dashboard.bridgeOnline ? "" : "danger"}`}><span className="admin-stat-icon"><ShieldCheck size={18} aria-hidden="true" /></span><div><small>Puente de tienda</small><strong>{dashboard.bridgeOnline ? "En línea" : "Sin respuesta"}</strong><span>{dashboard.onlinePlayers} personaje(s) conectado(s)</span></div></div>
              </div>
              {!dashboard.shopEnabled && <div className="form-error" role="alert"><AlertTriangle size={17} aria-hidden="true" /><span>La tienda está en mantenimiento. Los jugadores no pueden crear pedidos nuevos.</span></div>}
              {!dashboard.bridgeOnline && <div className="form-error" role="alert"><AlertTriangle size={17} aria-hidden="true" /><span>El puente ALE no ha enviado señal reciente. Las compras nuevas quedarán bloqueadas hasta que vuelva.</span></div>}
              <div className="admin-dashboard-grid">
                <Panel className="admin-dashboard-panel">
                  <div className="panel-heading"><div><p className="eyebrow">Ventas</p><h3>Productos más vendidos</h3></div><BarChart3 size={18} aria-hidden="true" /></div>
                  {dashboard.topProducts.length === 0 ? <p className="small-muted">Aún no hay ventas completadas.</p> : (
                    <ul className="admin-top-list">{dashboard.topProducts.map((product) => <li key={product.sku}><div><strong>{product.itemName}</strong><small>{product.sku}</small></div><span>{product.sold} vendido(s)</span><span className="admin-top-revenue">{product.revenueCopper > 0 && <MoneyAmount copper={product.revenueCopper} compact />}{product.revenueCopper > 0 && product.revenueFoc > 0 && <em> · </em>}{product.revenueFoc > 0 && <span className="shop-price-foc">{formatFoc(product.revenueFoc, 2)} <small>{economySettings?.name || "FOC"}</small></span>}{product.revenueCopper === 0 && product.revenueFoc === 0 && <span>—</span>}</span></li>)}</ul>
                  )}
                </Panel>
                <Panel className="admin-dashboard-panel">
                  <div className="panel-heading"><div><p className="eyebrow">Actividad</p><h3>Auditoría reciente</h3></div><Activity size={18} aria-hidden="true" /></div>
                  {dashboard.audit.length === 0 ? <p className="small-muted">Sin acciones administrativas registradas.</p> : (
                    <ul className="admin-audit-list">{dashboard.audit.slice(0, 8).map((entry) => <li key={entry.id}><span className="admin-audit-action">{entry.action}</span><div><strong>{entry.target || "—"}</strong><small>{formatDate(entry.createdAt)} · cuenta {entry.accountId}{entry.detail ? ` · ${entry.detail}` : ""}</small></div></li>)}</ul>
                  )}
                </Panel>
              </div>
              <Panel className="admin-dashboard-panel">
                <div className="panel-heading"><div><p className="eyebrow">Pedidos</p><h3>Actividad reciente</h3></div><ClipboardList size={18} aria-hidden="true" /></div>
                {dashboard.recentOrders.length === 0 ? <p className="small-muted">Todavía no hay pedidos.</p> : (
                  <div className="admin-orders-table-wrap"><table className="admin-orders-table"><thead><tr><th>Pedido</th><th>Personaje</th><th>Producto</th><th>Precio</th><th>Estado</th></tr></thead><tbody>{dashboard.recentOrders.map((order) => <tr key={order.id}><td>#{order.id}</td><td>{order.characterName}</td><td>{order.itemName}</td><td><OrderPrice order={order} focName={economySettings?.name || "FOC"} compact /></td><td><span className={`shop-order-status status-${order.status}`}>{orderStatusLabel(order.status)}</span></td></tr>)}</tbody></table></div>
                )}
              </Panel>
            </>
          )}
        </div>
      )}

      {tab === "catalog" && (
        <div className="admin-catalog-layout">
          <Panel className="admin-catalog-panel">
            <div className="admin-toolbar">
              <div className="shop-search"><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar por nombre, SKU o categoría…" aria-label="Buscar en el catálogo administrativo" /></div>
              <Button variant="primary" icon={<Plus size={16} aria-hidden="true" />} onClick={startNew}>Nuevo producto</Button>
            </div>
            {selectedSkus.size > 0 && (
              <div className="admin-bulk-bar"><span>{selectedSkus.size} seleccionado(s)</span><Button variant="quiet" loading={actionBusy === "bulk-on"} onClick={() => setConfirmRequest({ kind: "bulk", enabled: true, count: selectedSkus.size })}>Activar</Button><Button variant="quiet" loading={actionBusy === "bulk-off"} onClick={() => setConfirmRequest({ kind: "bulk", enabled: false, count: selectedSkus.size })}>Desactivar</Button><Button variant="quiet" onClick={() => setSelectedSkus(new Set())}>Limpiar</Button></div>
            )}
            {dataLoading && catalog.length === 0 && <div className="inline-state"><LoaderCircle size={18} className="spin" aria-hidden="true" /> Cargando catálogo…</div>}
            <ul className="admin-item-list">
              {visibleCatalog.map((item) => (
                <li key={item.sku} className={form?.sku === item.sku ? "editing" : ""}>
                  <input type="checkbox" className="admin-check" checked={selectedSkus.has(item.sku)} onChange={() => toggleSelected(item.sku)} aria-label={`Seleccionar ${item.name}`} />
                  <div className="admin-item-copy"><strong>{item.name}</strong><span>{item.sku} · {item.category} · {item.kind === "mount" ? `Hechizo #${item.refId}` : `Item #${item.refId} ×${item.quantity}`} · Pago: {item.allowGold && item.allowFoc ? `Oro o ${catalogFocName}` : item.allowFoc ? catalogFocName : "Oro"}</span></div>
                  <ShopPrice item={item} focName={catalogFocName} compact />
                  <span className={`admin-enabled ${item.enabled ? "on" : "off"}`}>{item.enabled ? "Activo" : "Inactivo"}</span>
                  <Button variant="quiet" onClick={() => startEdit(item)}>Editar</Button>
                </li>
              ))}
            </ul>
            {visibleCatalog.length === 0 && !dataLoading && <p className="small-muted">{search.trim() ? "No hay productos que coincidan con la búsqueda." : "Todavía no hay productos en el catálogo."}</p>}
          </Panel>

          {form && (
            <Panel className="admin-form-panel">
              <div className="panel-heading">
                <div><p className="eyebrow">{form.editing ? "Editar producto" : "Nuevo producto"}</p><h3>{form.name || "Nuevo artículo"}</h3></div>
                <Button variant="icon" icon={<X size={17} aria-hidden="true" />} onClick={() => setForm(null)} title="Cerrar formulario" aria-label="Cerrar formulario" />
              </div>
              <div className="admin-form-grid">
                <label className="admin-field"><span>Tipo</span><select value={form.kind} onChange={(event) => setForm({ ...form, kind: event.target.value, category: event.target.value === "mount" ? "Monturas" : form.category })}><option value="mount">Montura (aprender hechizo)</option><option value="item_mail">Item por correo del juego</option></select></label>
                <label className="admin-field"><span>SKU {form.editing ? <small>no editable</small> : <small>minúsculas, 3–64</small>}</span><input value={form.sku} disabled={form.editing} onChange={(event) => setForm({ ...form, sku: event.target.value })} placeholder="mount_458 o item_bolsa_20" /></label>
                <label className="admin-field admin-field-wide"><span>Nombre</span><input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} maxLength={128} /></label>
                <label className="admin-field"><span>Categoría</span><input value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })} maxLength={64} /></label>
                <label className="admin-field"><span>Precio (oro) <small>decimal permitido</small></span><input type="number" min="0" step="0.01" value={form.priceGold} onChange={(event) => setForm({ ...form, priceGold: event.target.value })} /></label>
                <fieldset className="admin-field admin-field-wide admin-currency-fieldset">
                  <legend>Monedas con las que se puede comprar este artículo</legend>
                  <div className="admin-payment-currencies">
                    <label className="admin-payment-option"><input type="checkbox" checked={form.allowGold} onChange={(event) => { setForm({ ...form, allowGold: event.target.checked }); setFormError(null); }} /><span>Oro del personaje</span></label>
                    <label className="admin-payment-option"><input type="checkbox" checked={form.allowFoc} onChange={(event) => { setForm({ ...form, allowFoc: event.target.checked }); setFormError(null); }} /><span>{catalogFocName} (cartera)</span></label>
                  </div>
                  <small className="form-hint">
                    {form.allowGold && form.allowFoc
                      ? `Con ambas activas, el jugador verá un modal para elegir y la conversión entre oro y ${catalogFocName}.`
                      : form.allowFoc
                        ? `Solo se podrá pagar con ${catalogFocName}: ${formatFoc(previewFocCenti / 100, 2)} ${catalogFocName} (calculado con la tasa de compra).`
                        : form.allowGold
                          ? `Solo se podrá pagar con oro: ${previewPriceCopper !== null ? formatMoney(previewPriceCopper) : "—"}.`
                          : "Selecciona al menos una moneda de pago."}
                    {form.allowFoc && economySettings && <> Precio en {catalogFocName}: {formatFoc(previewFocCenti / 100, 2)} {catalogFocName}.</>}
                  </small>
                </fieldset>
                <label className="admin-field"><span>{form.kind === "mount" ? "ID de hechizo" : "Entry del item"}</span><input type="number" min="1" value={form.refId} onChange={(event) => setForm({ ...form, refId: event.target.value })} /></label>
                <label className="admin-field"><span>Cantidad {form.kind === "mount" && <small>siempre 1</small>}</span><input type="number" min="1" max="200" disabled={form.kind === "mount"} value={form.kind === "mount" ? "1" : form.quantity} onChange={(event) => setForm({ ...form, quantity: event.target.value })} /></label>
                <label className="admin-field"><span>Orden</span><input type="number" value={form.sortOrder} onChange={(event) => setForm({ ...form, sortOrder: event.target.value })} /></label>
                <label className="admin-field admin-field-check"><input type="checkbox" checked={form.enabled} onChange={(event) => setForm({ ...form, enabled: event.target.checked })} /><span>Producto activo en la tienda</span></label>
                <label className="admin-field admin-field-wide"><span>Descripción</span><textarea rows={2} maxLength={500} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} /></label>
              </div>
              <p className="eyebrow admin-form-section">Requisitos del personaje <small>0 = sin restricción de máscara</small></p>
              <div className="admin-form-grid">
                <label className="admin-field"><span>Nivel mínimo</span><input type="number" min="0" max="80" value={form.level} onChange={(event) => setForm({ ...form, level: event.target.value })} /></label>
                <label className="admin-field"><span>Jinete (skill 762)</span><input type="number" min="0" value={form.riding} onChange={(event) => setForm({ ...form, riding: event.target.value })} /></label>
                <label className="admin-field"><span>Máscara de razas</span><input type="number" min="0" value={form.raceMask} onChange={(event) => setForm({ ...form, raceMask: event.target.value })} /></label>
                <label className="admin-field"><span>Máscara de clases</span><input type="number" min="0" value={form.classMask} onChange={(event) => setForm({ ...form, classMask: event.target.value })} /></label>
                <label className="admin-field"><span>Profesión (skill ID)</span><input type="number" min="0" value={form.profSkill} onChange={(event) => setForm({ ...form, profSkill: event.target.value })} /></label>
                <label className="admin-field"><span>Rango de profesión</span><input type="number" min="0" value={form.profRank} onChange={(event) => setForm({ ...form, profRank: event.target.value })} /></label>
                <label className="admin-field"><span>Requisito especial</span><select value={form.reqKind} onChange={(event) => setForm({ ...form, reqKind: event.target.value })}><option value="none">Ninguno</option><option value="achievement">Logro (cualquiera de los IDs)</option><option value="hardcore">Hardcore completado</option></select></label>
                <label className="admin-field"><span>IDs de logros <small>separados por coma</small></span><input value={form.reqIds} onChange={(event) => setForm({ ...form, reqIds: event.target.value })} placeholder="696, 691" /></label>
                <label className="admin-field admin-field-wide"><span>Texto del requisito <small>se muestra al jugador</small></span><input value={form.reqLabel} onChange={(event) => setForm({ ...form, reqLabel: event.target.value })} /></label>
              </div>
              {formError && <div className="form-error" role="alert"><AlertTriangle size={17} aria-hidden="true" /><span>{formError}</span></div>}
              {formMessage && <div className="form-notice" role="status"><Check size={17} aria-hidden="true" /><span>{formMessage}</span></div>}
              <div className="panel-actions">
                <Button variant="primary" icon={<Save size={16} aria-hidden="true" />} loading={saving} onClick={() => void handleSave()}>{form.editing ? "Guardar cambios" : "Crear producto"}</Button>
                <Button variant="quiet" onClick={() => setForm(null)}>Cancelar</Button>
                {form.editing && <Button variant="quiet" className="admin-danger-button" loading={saving} icon={<Trash2 size={16} aria-hidden="true" />} onClick={() => setConfirmRequest({ kind: "delete", name: form.name, sku: form.sku })}>Eliminar</Button>}
              </div>
            </Panel>
          )}
        </div>
      )}

      {tab === "orders" && (
        <Panel className="admin-orders-panel">
          <div className="panel-heading"><div><p className="eyebrow">Auditoría</p><h3>Pedidos</h3></div><ClipboardList size={18} aria-hidden="true" /></div>
          <div className="admin-order-filters">{ORDER_FILTERS.map((filter) => <button key={filter.value} type="button" aria-pressed={orderFilter === filter.value} className={`shop-chip${orderFilter === filter.value ? " active" : ""}`} onClick={() => setOrderFilter(filter.value)}>{filter.label} ({orders.filter((order) => matchesOrderFilter(order, filter.value)).length})</button>)}</div>
          {dataLoading && orders.length === 0 ? <div className="inline-state"><LoaderCircle size={18} className="spin" aria-hidden="true" /> Cargando pedidos…</div> : visibleOrders.length === 0 ? <p className="small-muted">No hay pedidos con este filtro.</p> : (
            <div className="admin-orders-table-wrap">
              <table className="admin-orders-table">
                <thead><tr><th>Pedido</th><th>Personaje</th><th>Producto</th><th>Precio</th><th>Estado</th><th>Error</th><th>Acciones</th></tr></thead>
                <tbody>
                  {visibleOrders.map((order) => (
                    <tr key={order.id}>
                      <td>#{order.id}<small>{formatDate(order.processedAt ?? order.createdAt)}</small></td>
                      <td>{order.characterName} <small>({order.guid})</small></td><td>{order.itemName}</td>
                      <td><OrderPrice order={order} focName={catalogFocName} compact /></td>
                      <td><span className={`shop-order-status status-${order.status}`}>{orderStatusLabel(order.status)}</span></td>
                      <td>{order.error || "—"}</td>
                      <td className="admin-order-actions">
                        {order.status === "failed" && <Button variant="quiet" icon={<RotateCcw size={14} aria-hidden="true" />} loading={actionBusy === `order-${order.id}`} onClick={() => setConfirmRequest({ kind: "retry", order })}>Reintentar</Button>}
                        {order.status === "pending" && <Button variant="quiet" icon={<XCircle size={14} aria-hidden="true" />} loading={actionBusy === `order-${order.id}`} onClick={() => setConfirmRequest({ kind: "cancel", order })}>Cancelar</Button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}

      {tab === "settings" && !settings && (
        <Panel className="admin-settings-panel">
          {dataLoading ? <div className="inline-state"><LoaderCircle size={18} className="spin" aria-hidden="true" /> Cargando ajustes…</div> : <p className="small-muted">No se pudieron cargar los ajustes. Usa «Actualizar datos» para reintentar.</p>}
        </Panel>
      )}
      {tab === "settings" && settings && (
        <div className="admin-settings-grid">
          <Panel className="admin-settings-panel">
            <div className="panel-heading"><div><p className="eyebrow">Operación</p><h3>Tienda y correo del juego</h3></div><Settings size={18} aria-hidden="true" /></div>
            <label className="admin-field admin-field-check"><input type="checkbox" checked={settings.enabled} onChange={(event) => setSettings({ ...settings, enabled: event.target.checked })} /><span>Tienda activa (desmarca para mantenimiento)</span></label>
            <label className="admin-field"><span>Asunto del correo</span><input value={settings.mailSubject} maxLength={128} onChange={(event) => setSettings({ ...settings, mailSubject: event.target.value })} /></label>
            <label className="admin-field"><span>Cuerpo del correo <small>usa {`{item}`} y {`{quantity}`}</small></span><textarea rows={4} maxLength={500} value={settings.mailBody} onChange={(event) => setSettings({ ...settings, mailBody: event.target.value })} /></label>
            <div className="panel-actions"><Button variant="primary" icon={<Save size={16} aria-hidden="true" />} loading={saving} onClick={() => void handleSettingsSave()}>Guardar ajustes</Button></div>
            <p className="form-hint">La tienda en mantenimiento rechaza pedidos nuevos; los pedidos pendientes pueden reintentarse o cancelarse desde la pestaña Pedidos. El texto del correo se aplica a los próximos items entregados.</p>
          </Panel>
          <Panel className="admin-settings-panel">
            <div className="panel-heading"><div><p className="eyebrow">Catálogo</p><h3>Renombrar categoría</h3></div><ShoppingBag size={18} aria-hidden="true" /></div>
            <label className="admin-field"><span>Categoría actual</span><input value={categoryFrom} onChange={(event) => setCategoryFrom(event.target.value)} placeholder="Monturas" list="admin-category-list" /></label>
            <datalist id="admin-category-list">{(dashboard ? Array.from(new Set(catalog.map((item) => item.category))) : []).map((category) => <option key={category} value={category} />)}</datalist>
            <label className="admin-field"><span>Nueva categoría</span><input value={categoryTo} onChange={(event) => setCategoryTo(event.target.value)} placeholder="Monturas del reino" maxLength={64} /></label>
            <div className="panel-actions"><Button variant="primary" icon={<Save size={16} aria-hidden="true" />} loading={saving} disabled={!categoryFrom.trim() || !categoryTo.trim()} onClick={() => void handleRenameCategory()}>Renombrar categoría</Button></div>
            <p className="form-hint">Mueve todos los productos de una categoría a otra. Después podrás editarlos individualmente.</p>
          </Panel>
          <Panel className="admin-settings-panel">
            <div className="panel-heading"><div><p className="eyebrow">Cuentas</p><h3>Código de recuperación</h3></div><KeyRound size={18} aria-hidden="true" /></div>
            <label className="admin-field"><span>Usuario de la cuenta</span><input value={resetUsername} onChange={(event) => setResetUsername(event.target.value)} placeholder="Nombre de cuenta" maxLength={16} autoComplete="off" /></label>
            <div className="panel-actions"><Button variant="primary" icon={<KeyRound size={16} aria-hidden="true" />} loading={resetCodeBusy} disabled={!resetUsername.trim()} onClick={() => void handleGenerateResetCode()}>Generar código temporal</Button></div>
            {resetCodeData && (
              <div className="form-notice" role="status">
                <Check size={17} aria-hidden="true" />
                <span>Código para <strong>{resetCodeData.username}</strong>: <span className="inline-code">{resetCodeData.code}</span> · caduca a las {new Date(resetCodeData.expiresAt * 1000).toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" })}. Compártelo por un canal privado.</span>
              </div>
            )}
            <p className="form-hint">El jugador lo introduce en «¿Olvidaste tu contraseña?». Caduca en 15 minutos y solo sirve una vez; al restablecerla se cierran sus sesiones.</p>
          </Panel>
          {economySettings && (
            <Panel className="admin-settings-panel">
              <div className="panel-heading"><div><p className="eyebrow">Economía</p><h3>Moneda FOC</h3></div><Coins size={18} aria-hidden="true" /></div>
              <label className="admin-field admin-field-check"><input type="checkbox" checked={economySettings.enabled} onChange={(event) => setEconomySettings({ ...economySettings, enabled: event.target.checked })} /><span>Intercambio FOC activo</span></label>
              <div className="economy-admin-grid">
                <label className="admin-field"><span>Nombre / ticker</span><input value={economySettings.name} maxLength={12} onChange={(event) => setEconomySettings({ ...economySettings, name: event.target.value })} /></label>
                <label className="admin-field"><span>Oro por 1 FOC (al comprar FOC)</span><input type="number" min="0.0001" step="0.0001" value={economyBuyGold} onChange={(event) => setEconomyBuyGold(event.target.value)} /></label>
                <label className="admin-field"><span>Oro por 1 FOC (al vender FOC)</span><input type="number" min="0.0001" step="0.0001" value={economySellGold} onChange={(event) => setEconomySellGold(event.target.value)} /></label>
                <label className="admin-field"><span>Mínimo FOC por operación <small>hasta 2 decimales</small></span><input type="number" min="0.01" step="0.01" inputMode="decimal" value={economyMinFoc} onChange={(event) => setEconomyMinFoc(event.target.value)} /></label>
                <label className="admin-field"><span>Capacidad del baúl (objetos)</span><input type="number" min="1" max="500" step="1" value={economyVaultCapacity} onChange={(event) => setEconomyVaultCapacity(Number(event.target.value) || 1)} /></label>
                <label className="admin-field"><span>Comisión por traspaso de objeto (oro)</span><input type="number" min="0" step="0.0001" value={economyTransferFeeGold} onChange={(event) => setEconomyTransferFeeGold(event.target.value)} /></label>
                <label className="admin-field"><span>Comisión por envío de oro (oro)</span><input type="number" min="0" step="0.0001" value={economyGoldSendFeeGold} onChange={(event) => setEconomyGoldSendFeeGold(event.target.value)} /></label>
                <label className="admin-field"><span>Máximo FOC por operación <small>hasta 2 decimales</small></span><input type="number" min="0.01" step="0.01" inputMode="decimal" value={economyMaxFoc} onChange={(event) => setEconomyMaxFoc(event.target.value)} /></label>
              </div>
              <p className="form-hint">El oro se expresa en oro del juego (1 = 1 moneda de oro). Los importes FOC admiten dos decimales (por ejemplo 0.01 o 12.50). En la tienda, el precio en FOC de cada artículo se calcula con la tasa de compra. La tasa de venta no puede superar a la de compra para evitar arbitraje.</p>
              <div className="economy-admin-icon-preview">
                {economyIconPreview ? <img src={economyIconPreview} alt="Icono FOC actual" /> : <span className="foc-coin-fallback" style={{ width: 36, height: 36, fontSize: 12 }}><span>FC</span></span>}
                <span>{economyIconPreview ? "Icono PNG personalizado. Si no existe, se muestran las letras FC decoradas." : "Sin PNG: se usa el respaldo FC decorado."}</span>
              </div>
              <label className="admin-field"><span>Subir icono PNG (máx. 512 KB)</span><input type="file" accept="image/png" onChange={(event) => void handleEconomyIcon(event)} disabled={economyBusy} /></label>
              <div className="panel-actions"><Button variant="primary" icon={<Save size={16} aria-hidden="true" />} loading={economyBusy} onClick={() => void handleSaveEconomy()}>Guardar economía FOC</Button></div>
            </Panel>
          )}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmRequest)}
        title={confirmRequest?.kind === "delete" ? "Eliminar producto del catálogo" : confirmRequest?.kind === "cancel" ? `Cancelar pedido #${confirmRequest.order.id}` : confirmRequest?.kind === "retry" ? `Reintentar pedido #${confirmRequest.order.id}` : confirmRequest?.kind === "bulk" ? `${confirmRequest.enabled ? "Activar" : "Desactivar"} ${confirmRequest.count} producto(s)` : ""}
        eyebrow="Administración"
        icon={confirmRequest?.kind === "delete" ? <Trash2 size={23} aria-hidden="true" /> : confirmRequest?.kind === "cancel" ? <XCircle size={23} aria-hidden="true" /> : confirmRequest?.kind === "retry" ? <RotateCcw size={23} aria-hidden="true" /> : <AlertTriangle size={23} aria-hidden="true" />}
        tone={confirmRequest?.kind === "bulk" && confirmRequest.enabled ? "default" : "danger"}
        confirmLabel={confirmRequest?.kind === "delete" ? "Eliminar producto" : confirmRequest?.kind === "cancel" ? "Cancelar pedido" : confirmRequest?.kind === "retry" ? "Reintentar pedido" : confirmRequest?.kind === "bulk" ? (confirmRequest.enabled ? "Activar productos" : "Desactivar productos") : "Confirmar"}
        cancelLabel="Volver"
        busy={saving || actionBusy !== null}
        onCancel={() => { if (!saving && actionBusy === null) setConfirmRequest(null); }}
        onConfirm={() => void executeConfirm()}
      >
        {confirmRequest?.kind === "delete" && (
          <>
            <p>Vas a eliminar <strong>{confirmRequest.name}</strong> del catálogo de la tienda.</p>
            <p className="confirm-note">Solo es posible si el producto no tiene pedidos asociados. Esta acción no se puede deshacer.</p>
          </>
        )}
        {confirmRequest?.kind === "cancel" && (
          <>
            <p>Vas a cancelar el pedido <strong>#{confirmRequest.order.id}</strong> de <strong>{confirmRequest.order.itemName}</strong> para {confirmRequest.order.characterName}.</p>
            <div className="confirm-summary">
              <div className="confirm-summary-line"><span>Importe</span><strong><OrderPrice order={confirmRequest.order} focName={catalogFocName} compact /></strong></div>
              <div className="confirm-summary-line"><span>Efecto</span><strong>{confirmRequest.order.currency === "foc" && confirmRequest.order.priceFoc > 0 ? `Se devolverán ${formatFoc(confirmRequest.order.priceFoc, 2)} ${catalogFocName}` : "El pedido quedará fallido y no se cobrará"}</strong></div>
            </div>
            <p className="confirm-warning"><AlertTriangle size={16} aria-hidden="true" style={{ flex: "none", marginTop: 2 }} /><span>El puente de la tienda podría estar procesando el pedido en este instante. Si ya se entregó, la cancelación no tendrá efecto.</span></p>
          </>
        )}
        {confirmRequest?.kind === "bulk" && (
          <>
            <p>Vas a {confirmRequest.enabled ? "activar" : "desactivar"} <strong>{confirmRequest.count}</strong> producto(s) seleccionado(s).</p>
            <p className="confirm-note">{confirmRequest.enabled ? "Los productos volverán a estar disponibles si el resto de ajustes de la tienda lo permiten." : "Los productos desactivados dejarán de mostrarse y de poder comprarse; se conserva su historial."}</p>
          </>
        )}
        {confirmRequest?.kind === "retry" && (
          <>
            <p>Vas a devolver a la cola el pedido <strong>#{confirmRequest.order.id}</strong> de <strong>{confirmRequest.order.itemName}</strong> para {confirmRequest.order.characterName}.</p>
            <div className="confirm-summary">
              <div className="confirm-summary-line"><span>Importe</span><strong><OrderPrice order={confirmRequest.order} focName={catalogFocName} compact /></strong></div>
              <div className="confirm-summary-line"><span>Efecto</span><strong>{confirmRequest.order.currency === "foc" && confirmRequest.order.priceFoc > 0 ? `Se reservarán de nuevo ${formatFoc(confirmRequest.order.priceFoc, 2)} ${catalogFocName}` : "Se volverá a intentar el cobro y la entrega"}</strong></div>
            </div>
            <p className="confirm-note">El servidor comprobará el saldo actual antes de reenviarlo al puente de la tienda. Si falla otra vez, el pedido volverá a quedar fallido y se devolverá la reserva FOC.</p>
          </>
        )}
      </ConfirmDialog>
    </div>
  );
}
