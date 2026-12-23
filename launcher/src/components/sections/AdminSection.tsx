import { useCallback, useEffect, useState } from "react";
import QRCode from "qrcode";
import { AlertTriangle, Check, KeyRound, LoaderCircle, LockKeyhole, Plus, RefreshCw, Save, ShieldCheck, X } from "lucide-react";
import type { AdminPermissions, ShopItem, ShopOrder } from "../../types";
import { adminEnroll, adminUnlock, getAdminCatalog, getAdminOrders, saveAdminCatalogItem } from "../../api";
import { errorMessage, formatMoney } from "../../utils/format";
import { SectionIntro } from "../ui/SectionIntro";
import { Panel } from "../ui/Panel";
import { Button } from "../ui/Button";
import { MoneyAmount } from "../ui/MoneyAmount";

interface AdminSectionProps {
  apiUrl: string;
  token: string;
  permissions: AdminPermissions | null;
  onRefreshPermissions: () => void;
}

interface AdminForm {
  editing: boolean;
  sku: string;
  kind: string;
  name: string;
  description: string;
  category: string;
  icon: string;
  priceGold: string;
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
  priceGold: "100", refId: "", quantity: "1", enabled: true, sortOrder: "0",
  level: "0", riding: "0", raceMask: "0", classMask: "0", profSkill: "0", profRank: "0", reqKind: "none", reqIds: "", reqLabel: "",
};

function formFromItem(item: ShopItem): AdminForm {
  const req = item.requirements;
  return {
    editing: true, sku: item.sku, kind: item.kind, name: item.name, description: item.description || "", category: item.category, icon: item.icon,
    priceGold: (item.priceCopper / 10000).toFixed(2).replace(/\.00$/, ""), refId: String(item.refId), quantity: String(item.quantity),
    enabled: item.enabled, sortOrder: String(item.sortOrder), level: String(req.level), riding: String(req.riding),
    raceMask: String(req.raceMask), classMask: String(req.classMask), profSkill: String(req.profSkill), profRank: String(req.profRank),
    reqKind: req.reqKind || "none", reqIds: (req.reqIds || []).join(", "), reqLabel: req.reqLabel || "",
  };
}

function numberOrZero(value: string): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.floor(parsed)) : 0;
}

/** Panel de administración dentro del launcher: catálogo y pedidos con 2FA. */
export function AdminSection({ apiUrl, token, permissions, onRefreshPermissions }: AdminSectionProps) {
  const [password, setPassword] = useState("");
  const [enrollmentCode, setEnrollmentCode] = useState("");
  const [totp, setTotp] = useState("");
  const [enrollData, setEnrollData] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"catalog" | "orders">("catalog");
  const [catalog, setCatalog] = useState<ShopItem[]>([]);
  const [orders, setOrders] = useState<ShopOrder[]>([]);
  const [dataLoading, setDataLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [form, setForm] = useState<AdminForm | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [formMessage, setFormMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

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
    try {
      const [items, orderList] = await Promise.all([
        getAdminCatalog(apiUrl, token, adminKey),
        getAdminOrders(apiUrl, token, adminKey),
      ]);
      setCatalog(items);
      setOrders(orderList);
    } catch (loadError) {
      setError(errorMessage(loadError));
    } finally {
      setDataLoading(false);
    }
  }, [apiUrl, token]);

  useEffect(() => {
    if (adminToken) void loadAdminData(adminToken);
  }, [adminToken, loadAdminData]);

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
      setAdminToken(result.adminToken);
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

  function lockPanel() {
    setAdminToken(null);
    setCatalog([]);
    setOrders([]);
    setForm(null);
    setError(null);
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
    if (!form || !adminToken) return;
    setFormError(null); setFormMessage(null);
    const sku = form.sku.trim().toLowerCase();
    if (!/^[a-z0-9_-]{3,64}$/.test(sku)) { setFormError("El SKU debe tener 3–64 caracteres: minúsculas, números, guion o guion bajo."); return; }
    if (form.name.trim().length < 2) { setFormError("Escribe un nombre para el producto."); return; }
    const priceCopper = Math.round(Number(form.priceGold) * 10000);
    if (!Number.isFinite(priceCopper) || priceCopper < 0) { setFormError("El precio en oro no es válido."); return; }
    if (numberOrZero(form.refId) < 1) { setFormError("Indica el ID de hechizo (montura) o de item (correo)."); return; }
    const payload = {
      sku, kind: form.kind, name: form.name.trim(), description: form.description.trim() || null, category: form.category.trim() || "Monturas",
      icon: form.icon.trim() || (form.kind === "mount" ? "mount" : "item"), priceCopper, refId: numberOrZero(form.refId),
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
      setForm({ ...form, editing: true });
      await loadAdminData(adminToken);
    } catch (saveError) {
      setFormError(errorMessage(saveError));
    } finally {
      setSaving(false);
    }
  }

  const visibleCatalog = catalog.filter((item) => {
    const term = search.trim().toLowerCase();
    return !term || item.name.toLowerCase().includes(term) || item.sku.toLowerCase().includes(term) || item.category.toLowerCase().includes(term);
  });

  /* ----------------------------- Puerta de acceso ------------------------- */
  if (!adminToken) {
    return (
      <div className="section-stack">
        <SectionIntro eyebrow="Administración del reino" title="Panel de administración" description="Gestiona el catálogo de la tienda y revisa los pedidos del reino. El acceso requiere una cuenta con permisos de administrador y verificación en dos pasos." />
        <Panel className="admin-lock-card">
          <div className="admin-lock-heading">
            <span className="admin-lock-icon"><ShieldCheck size={28} aria-hidden="true" /></span>
            <div>
              <h3>{permissions?.isAdmin ? "Verificación de administrador" : "Acceso restringido"}</h3>
              <p>{permissions?.isAdmin ? "Introduce tu contraseña y el código de tu aplicación de autenticación. La sesión administrativa caduca a los 15 minutos." : "Esta cuenta no tiene el nivel de administrador requerido. Si crees que es un error, comprueba tu nivel GM en el servidor."}</p>
            </div>
          </div>
          {!permissions?.isAdmin ? (
            <div className="form-hint">Nivel mínimo requerido: GM {permissions?.minGmlevel ?? 3}.</div>
          ) : (
            <div className="admin-unlock-form">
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
                  <Button variant="primary" icon={<KeyRound size={17} aria-hidden="true" />} loading={busy} onClick={() => void handleEnroll()}>Generar mi 2FA</Button>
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
                  <Button variant="primary" icon={<LockKeyhole size={17} aria-hidden="true" />} loading={busy} disabled={totp.length !== 6} onClick={() => void handleUnlock()}>Desbloquear panel</Button>
                </>
              )}
              {error && <div className="form-error" role="alert"><AlertTriangle size={17} aria-hidden="true" /><span>{error}</span></div>}
              <p className="form-hint">La verificación exige GM {permissions.minGmlevel} o superior, contraseña correcta y un código TOTP válido. Los intentos fallidos se bloquean temporalmente.</p>
            </div>
          )}
        </Panel>
      </div>
    );
  }

  /* ------------------------------ Panel desbloqueado ---------------------- */
  return (
    <div className="section-stack">
      <SectionIntro eyebrow="Administración del reino" title="Panel de administración" description="Gestiona el catálogo de la tienda y revisa los pedidos del reino." />
      <Panel className="admin-session-bar">
        <div className="admin-session-info"><ShieldCheck size={18} aria-hidden="true" /><span>Sesión administrativa activa · caduca en 15 minutos</span></div>
        <Button variant="quiet" icon={<LockKeyhole size={15} aria-hidden="true" />} onClick={lockPanel}>Bloquear panel</Button>
      </Panel>
      <div className="admin-tabs" role="tablist" aria-label="Secciones de administración">
        <button type="button" role="tab" aria-selected={tab === "catalog"} className={tab === "catalog" ? "active" : ""} onClick={() => setTab("catalog")}>Catálogo</button>
        <button type="button" role="tab" aria-selected={tab === "orders"} className={tab === "orders" ? "active" : ""} onClick={() => setTab("orders")}>Pedidos</button>
        <Button variant="icon" icon={<RefreshCw size={17} className={dataLoading ? "spin" : ""} aria-hidden="true" />} onClick={() => adminToken && void loadAdminData(adminToken)} title="Actualizar datos" aria-label="Actualizar datos de administración" disabled={dataLoading} />
      </div>
      {error && <div className="form-error" role="alert"><AlertTriangle size={17} aria-hidden="true" /><span>{error}</span></div>}

      {tab === "catalog" && (
        <div className="admin-catalog-layout">
          <Panel className="admin-catalog-panel">
            <div className="admin-toolbar">
              <div className="shop-search"><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar por nombre, SKU o categoría…" aria-label="Buscar en el catálogo administrativo" /></div>
              <Button variant="primary" icon={<Plus size={16} aria-hidden="true" />} onClick={startNew}>Nuevo producto</Button>
            </div>
            {dataLoading && catalog.length === 0 && <div className="inline-state"><LoaderCircle size={18} className="spin" aria-hidden="true" /> Cargando catálogo…</div>}
            <ul className="admin-item-list">
              {visibleCatalog.map((item) => (
                <li key={item.sku} className={form?.sku === item.sku ? "editing" : ""}>
                  <div className="admin-item-copy">
                    <strong>{item.name}</strong>
                    <span>{item.sku} · {item.category} · {item.kind === "mount" ? `Hechizo #${item.refId}` : `Item #${item.refId} ×${item.quantity}`}</span>
                  </div>
                  <MoneyAmount copper={item.priceCopper} compact />
                  <span className={`admin-enabled ${item.enabled ? "on" : "off"}`}>{item.enabled ? "Activo" : "Inactivo"}</span>
                  <Button variant="quiet" onClick={() => startEdit(item)}>Editar</Button>
                </li>
              ))}
            </ul>
            {visibleCatalog.length === 0 && !dataLoading && <p className="small-muted">No hay productos que coincidan con la búsqueda.</p>}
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
              </div>
            </Panel>
          )}
        </div>
      )}

      {tab === "orders" && (
        <Panel className="admin-orders-panel">
          <div className="panel-heading"><div><p className="eyebrow">Auditoría</p><h3>Últimos pedidos</h3></div><span className="panel-icon"><RefreshCw size={18} aria-hidden="true" /></span></div>
          {orders.length === 0 ? <p className="small-muted">Todavía no hay pedidos.</p> : (
            <div className="admin-orders-table-wrap">
              <table className="admin-orders-table">
                <thead><tr><th>Pedido</th><th>Personaje</th><th>Producto</th><th>Precio</th><th>Estado</th><th>Error</th></tr></thead>
                <tbody>
                  {orders.map((order) => (
                    <tr key={order.id}>
                      <td>#{order.id}</td><td>{order.characterName} <small>({order.guid})</small></td><td>{order.itemName}</td>
                      <td>{formatMoney(order.priceCopper)}</td><td><span className={`shop-order-status status-${order.status}`}>{order.status}</span></td><td>{order.error || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}
    </div>
  );
}
