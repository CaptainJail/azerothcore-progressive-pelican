import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronRight,
  Download,
  Eye,
  EyeOff,
  FolderOpen,
  HardDrive,
  Home,
  LoaderCircle,
  LockKeyhole,
  LogIn,
  LogOut,
  RefreshCw,
  ScrollText,
  Server,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Swords,
  UserPlus,
  Users,
} from "lucide-react";
import { Crest } from "./components/Crest";
import {
  API_STORAGE_KEY,
  DEFAULT_API_BASE_URL,
  DEFAULT_REALM_HOST,
  GAME_PATH_STORAGE_KEY,
  SESSION_STORAGE_KEY,
  apiHealth,
  checkRealm,
  chooseGameDirectory,
  isTauri,
  listCharacters,
  loginAccount,
  normalizeBaseUrl,
  readStoredSession,
  registerAccount,
} from "./api";
import type { Account, AuthMode, AuthSession, CharacterSummary, Health, RealmStatus, Section } from "./types";

const APP_VERSION = "0.1.0";
const SERVER_NAME = "Forja del Reino";
const REALM_LABEL = "Reino Progresivo";
const GAME_LABEL = "World of Warcraft · Wrath of the Lich King 3.3.5a";
const EXPANSION_NAMES: Record<number, string> = { 0: "Classic", 1: "The Burning Crusade", 2: "Wrath of the Lich King" };

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "No se pudo completar la operación.";
}

function formatDate(unixSeconds: number): string {
  try {
    return new Intl.DateTimeFormat("es", { day: "2-digit", month: "short", year: "numeric" }).format(new Date(unixSeconds * 1000));
  } catch {
    return "—";
  }
}

function StatusBadge({ state, label, detail }: { state: "online" | "offline" | "pending" | "unknown"; label: string; detail?: string }) {
  return (
    <div className={`status-badge status-${state}`} title={detail}>
      <span className="status-dot" aria-hidden="true" />
      <span className="status-label">{label}</span>
      {detail && <span className="status-detail">{detail}</span>}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Autenticación                                                              */
/* -------------------------------------------------------------------------- */

interface AuthScreenProps {
  apiUrl: string;
  health: Health | null;
  healthError: string | null;
  realm: RealmStatus | null;
  notice: string | null;
  prefillUsername: string;
  initialMode?: AuthMode;
  onLogin: (username: string, password: string) => Promise<void>;
  onRegister: (username: string, password: string, email: string) => Promise<string>;
  onClearNotice: () => void;
  onCheckApi: () => void;
}

function AuthScreen({ apiUrl, health, healthError, realm, notice, prefillUsername, initialMode = "login", onLogin, onRegister, onClearNotice, onCheckApi }: AuthScreenProps) {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [username, setUsername] = useState(prefillUsername);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [localNotice, setLocalNotice] = useState<string | null>(null);

  useEffect(() => {
    if (prefillUsername) setUsername(prefillUsername);
  }, [prefillUsername]);

  function switchMode(next: AuthMode) {
    setMode(next);
    setFormError(null);
    setLocalNotice(null);
    setPassword("");
    setConfirm("");
    onClearNotice();
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setLocalNotice(null);
    onClearNotice();
    const cleanUsername = username.trim();
    const cleanEmail = email.trim();
    if (mode === "register") {
      if (!/^[A-Za-z0-9]{4,16}$/.test(cleanUsername)) {
        setFormError("El usuario debe tener entre 4 y 16 caracteres, solo letras y números.");
        return;
      }
      if (!/^[\x21-\x7E]{6,16}$/.test(password)) {
        setFormError("La contraseña debe tener entre 6 y 16 caracteres ASCII visibles, sin espacios.");
        return;
      }
      if (password !== confirm) {
        setFormError("Las contraseñas no coinciden.");
        return;
      }
      if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        setFormError("El correo electrónico no tiene un formato válido.");
        return;
      }
    } else if (!cleanUsername || !password) {
      setFormError("Escribe tu usuario y tu contraseña.");
      return;
    }

    setSubmitting(true);
    try {
      if (mode === "register") {
        const account = await onRegister(cleanUsername, password, cleanEmail);
        setLocalNotice(`La cuenta ${account} se creó en el servidor. Ya puedes iniciar sesión.`);
        setMode("login");
        setUsername(account);
        setPassword("");
        setConfirm("");
        setEmail("");
      } else {
        await onLogin(cleanUsername, password);
      }
    } catch (error) {
      setFormError(errorMessage(error));
    } finally {
      setSubmitting(false);
    }
  }

  const apiOnline = health?.ok === true;
  const apiState: "online" | "offline" | "pending" = healthError ? "offline" : health ? "online" : "pending";
  const realmState = (value: boolean | undefined): "online" | "offline" | "unknown" => value === true ? "online" : value === false ? "offline" : "unknown";
  const showNotice = localNotice || notice;

  return (
    <div className="auth-shell">
      <section className="auth-brand" aria-label={`${SERVER_NAME}: presentación`}>
        <div className="brand-veil" aria-hidden="true" />
        <div className="brand-topline">
          <Crest className="brand-crest" />
          <div>
            <p className="eyebrow">Reino privado · Wrath of the Lich King</p>
            <p className="brand-name">{SERVER_NAME}</p>
          </div>
        </div>

        <div className="brand-copy">
          <p className="brand-kicker">La forja está encendida</p>
          <h1>
            Tu próxima leyenda
            <span>no se descarga.</span>
            <em>Se forja.</em>
          </h1>
          <p className="brand-lead">
            Un único acceso para tu cuenta del reino, tu cliente de juego y todo lo que viene después. Sin lanzadores prestados, sin atajos.
          </p>
          <div className="brand-actions">
            <span><UserPlus size={16} aria-hidden="true" /> Crea tu cuenta del servidor</span>
            <span><Swords size={16} aria-hidden="true" /> Entra con las credenciales del juego</span>
            <span><Download size={16} aria-hidden="true" /> Prepara el cliente para los parches</span>
          </div>
        </div>

        <div className="brand-status" aria-label="Estado del reino">
          <button type="button" className="status-refresh" onClick={onCheckApi} title="Volver a comprobar la conexión" aria-label="Volver a comprobar la conexión">
            <RefreshCw size={14} aria-hidden="true" />
          </button>
          <StatusBadge state={apiState} label="API del launcher" detail={health?.version ? `v${health.version}` : healthError ? "Sin conexión" : "Comprobando"} />
          <StatusBadge state={realmState(realm?.auth)} label="Autenticación" detail={realm ? "Puerto 3724" : "Solo app"} />
          <StatusBadge state={realmState(realm?.world)} label="Mundo" detail={realm ? "Puerto 8085" : "Solo app"} />
          <span className="api-url" title={apiUrl}>{apiUrl.replace(/^https?:\/\//, "")}</span>
        </div>
      </section>

      <section className="auth-panel" aria-label="Cuenta del servidor">
        <div className="auth-panel-inner">
          <div className="auth-card-heading">
            <div className="seal-mini" aria-hidden="true"><Sparkles size={18} /></div>
            <div>
              <p className="eyebrow">{mode === "register" ? "Primer paso" : "Bienvenido de vuelta"}</p>
              <h2>{mode === "register" ? "Forja tu cuenta" : "Accede al reino"}</h2>
            </div>
          </div>

          <div className="auth-tabs" role="tablist" aria-label="Acceso o registro">
            <button type="button" role="tab" aria-selected={mode === "login"} className={mode === "login" ? "active" : ""} onClick={() => switchMode("login")}>
              <LogIn size={16} aria-hidden="true" /> Iniciar sesión
            </button>
            <button type="button" role="tab" aria-selected={mode === "register"} className={mode === "register" ? "active" : ""} onClick={() => switchMode("register")}>
              <UserPlus size={16} aria-hidden="true" /> Crear cuenta
            </button>
          </div>

          {showNotice && (
            <div className="form-notice" role="status">
              <Check size={17} aria-hidden="true" /> <span>{showNotice}</span>
            </div>
          )}

          <form className="auth-form" onSubmit={handleSubmit} noValidate>
            <label className="field">
              <span className="field-label">Usuario <small>4–16 · letras y números</small></span>
              <div className="field-control">
                <Users size={17} aria-hidden="true" />
                <input
                  name="username"
                  autoComplete="username"
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  placeholder="p. ej. forjador"
                  maxLength={16}
                  required
                  disabled={submitting}
                />
              </div>
            </label>

            {mode === "register" && (
              <label className="field">
                <span className="field-label">Correo electrónico <small>opcional</small></span>
                <div className="field-control">
                  <ScrollText size={17} aria-hidden="true" />
                  <input
                    name="email"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="tu@correo.com"
                    maxLength={254}
                    disabled={submitting}
                  />
                </div>
              </label>
            )}

            <label className="field">
              <span className="field-label">Contraseña <small>{mode === "register" ? "6–16 · sin espacios" : "La misma que en el juego"}</small></span>
              <div className="field-control">
                <LockKeyhole size={17} aria-hidden="true" />
                <input
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete={mode === "register" ? "new-password" : "current-password"}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="••••••••"
                  maxLength={16}
                  required
                  disabled={submitting}
                />
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => setShowPassword((value) => !value)}
                  aria-label={showPassword ? "Ocultar contraseña" : "Mostrar contraseña"}
                  title={showPassword ? "Ocultar contraseña" : "Mostrar contraseña"}
                >
                  {showPassword ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
                </button>
              </div>
            </label>

            {mode === "register" && (
              <label className="field">
                <span className="field-label">Repite la contraseña</span>
                <div className="field-control">
                  <ShieldCheck size={17} aria-hidden="true" />
                  <input
                    name="confirm-password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    value={confirm}
                    onChange={(event) => setConfirm(event.target.value)}
                    placeholder="••••••••"
                    maxLength={16}
                    required
                    disabled={submitting}
                  />
                </div>
              </label>
            )}

            {formError && (
              <div className="form-error" role="alert">
                <AlertTriangle size={17} aria-hidden="true" /> <span>{formError}</span>
              </div>
            )}

            <button type="submit" className="btn btn-primary btn-wide" disabled={submitting || !apiOnline}>
              {submitting ? <LoaderCircle size={18} className="spin" aria-hidden="true" /> : mode === "register" ? <UserPlus size={18} aria-hidden="true" /> : <LogIn size={18} aria-hidden="true" />}
              {submitting ? "Contactando con el servidor…" : mode === "register" ? "Crear cuenta del servidor" : "Entrar al reino"}
              {!submitting && <ArrowRight size={17} aria-hidden="true" />}
            </button>

            {!apiOnline && (
              <p className="form-hint form-hint-warn">
                {healthError || "Comprobando la conexión con la API del launcher…"} Puedes cambiar la dirección en Ajustes después de iniciar sesión.
              </p>
            )}
            {mode === "register" && apiOnline && (
              <p className="form-hint">
                La cuenta se crea directamente en <strong>{REALM_LABEL}</strong> con expansión <strong>Wrath of the Lich King</strong>. El correo es opcional.
              </p>
            )}
            {mode === "login" && apiOnline && (
              <p className="form-hint">Tu cuenta y tus personajes se consultan en el servidor. La contraseña nunca se guarda en el launcher.</p>
            )}
          </form>

          <div className="auth-switch">
            {mode === "login" ? (
              <button type="button" onClick={() => switchMode("register")}>¿Aún no tienes cuenta? <span>Forja una ahora</span></button>
            ) : (
              <button type="button" onClick={() => switchMode("login")}>¿Ya tienes cuenta? <span>Inicia sesión</span></button>
            )}
          </div>
        </div>
        <p className="auth-footnote">{GAME_LABEL} · Launcher v{APP_VERSION}</p>
      </section>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Aplicación autenticada                                                     */
/* -------------------------------------------------------------------------- */

interface ShellProps {
  session: AuthSession;
  apiUrl: string;
  health: Health | null;
  healthError: string | null;
  realm: RealmStatus | null;
  gamePath: string;
  onChooseFolder: () => void;
  onLogout: () => void;
  onRefreshStatus: () => void;
}

function Sidebar({ session, health, realm, onLogout, section, onNavigate }: {
  session: AuthSession;
  health: Health | null;
  realm: RealmStatus | null;
  onLogout: () => void;
  section: Section;
  onNavigate: (section: Section) => void;
}) {
  const realmState = realm?.world === true ? "online" : realm?.world === false ? "offline" : "pending";
  const apiState = health?.ok ? "online" : "offline";
  return (
    <aside className="sidebar">
      <div className="sidebar-brand">
        <Crest className="sidebar-crest" />
        <div>
          <p className="eyebrow">Reino privado</p>
          <p className="sidebar-name">{SERVER_NAME}</p>
          <p className="sidebar-realm">{REALM_LABEL}</p>
        </div>
      </div>

      <nav className="side-nav" aria-label="Secciones del launcher">
        <SidebarButton target="home" icon={<Home size={19} aria-hidden="true" />} label="Inicio" active={section === "home"} onSelect={onNavigate} />
        <SidebarButton target="patches" icon={<Download size={19} aria-hidden="true" />} label="Parches" active={section === "patches"} onSelect={onNavigate} />
        <SidebarButton target="shop" icon={<ShoppingBag size={19} aria-hidden="true" />} label="Tienda" active={section === "shop"} onSelect={onNavigate} />
        <SidebarButton target="account" icon={<Users size={19} aria-hidden="true" />} label="Cuenta" active={section === "account"} onSelect={onNavigate} />
      </nav>

      <div className="sidebar-spacer" />

      <div className="sidebar-status">
        <p className="eyebrow">Estado del reino</p>
        <StatusBadge state={apiState} label="API" detail={health?.version ? `v${health.version}` : "Sin conexión"} />
        <StatusBadge state={realmState === "online" ? "online" : realmState === "offline" ? "offline" : "unknown"} label="Mundo" detail={realm ? (realm.world ? "En línea" : "Offline") : "Solo app"} />
      </div>

      <div className="sidebar-account">
        <div className="avatar-rune" aria-hidden="true">{session.account.username.slice(0, 1)}</div>
        <div className="sidebar-account-copy">
          <span className="account-name">{session.account.username}</span>
          <span className="account-sub">ID {session.account.id} · {EXPANSION_NAMES[session.account.expansion] ?? "WotLK"}</span>
        </div>
        <button type="button" className="icon-button" onClick={onLogout} title="Cerrar sesión" aria-label="Cerrar sesión">
          <LogOut size={17} aria-hidden="true" />
        </button>
      </div>
    </aside>
  );
}

function SidebarButton({ target, icon, label, active, onSelect }: {
  target: Section;
  icon: ReactNode;
  label: string;
  active: boolean;
  onSelect: (section: Section) => void;
}) {
  return (
    <button type="button" className={`side-nav-button${active ? " active" : ""}`} aria-current={active ? "page" : undefined} onClick={() => onSelect(target)}>
      {icon}
      <span>{label}</span>
      <ChevronRight size={15} className="side-nav-chevron" aria-hidden="true" />
    </button>
  );
}

function HomeSection({ account, health, healthError, realm, gamePath, onChooseFolder, onNavigate }: {
  account: Account;
  health: Health | null;
  healthError: string | null;
  realm: RealmStatus | null;
  gamePath: string;
  onChooseFolder: () => void;
  onNavigate: (section: Section) => void;
}) {
  const realmAuth: "online" | "offline" | "unknown" = realm?.auth === true ? "online" : realm?.auth === false ? "offline" : "unknown";
  const realmWorld: "online" | "offline" | "unknown" = realm?.world === true ? "online" : realm?.world === false ? "offline" : "unknown";
  const apiState = health?.ok ? "online" : healthError ? "offline" : "pending";
  const folderName = gamePath ? gamePath.split(/[\\/]/).filter(Boolean).slice(-1)[0] : "";

  return (
    <div className="section-stack">
      <section className="hero-panel panel">
        <div className="hero-runes" aria-hidden="true" />
        <div className="hero-copy">
          <p className="eyebrow"><Sparkles size={14} aria-hidden="true" /> Cuenta forjada · El yunque te espera</p>
          <h1>Bienvenido, <span>{account.username.toLowerCase()}.</span></h1>
          <p>
            Tu cuenta del reino está lista. Configura la carpeta de tu cliente para que el launcher sepa qué versión tienes y pueda prepararte los siguientes pasos.
          </p>
          <div className="hero-actions">
            <button type="button" className="btn btn-primary" onClick={onChooseFolder}>
              <FolderOpen size={17} aria-hidden="true" /> {gamePath ? "Cambiar carpeta del juego" : "Elegir carpeta del juego"}
            </button>
            <button type="button" className="btn btn-quiet" onClick={() => onNavigate("account")}>
              Ver mi cuenta <ArrowRight size={16} aria-hidden="true" />
            </button>
          </div>
        </div>
        <div className="hero-seal" aria-hidden="true">
          <div className="hero-orbit orbit-one" />
          <div className="hero-orbit orbit-two" />
          <Crest className="hero-crest" />
          <span className="hero-seal-caption">WOTLK · 3.3.5A</span>
        </div>
      </section>

      <div className="section-heading-row">
        <div>
          <p className="eyebrow">Estado en tiempo real</p>
          <h2>La forja, de un vistazo</h2>
        </div>
        <span className="small-muted">{health?.realm ? `${health.realm} · ${GAME_LABEL}` : GAME_LABEL}</span>
      </div>

      <div className="stat-grid">
        <article className="stat-tile panel">
          <div className="stat-icon"><Server size={20} aria-hidden="true" /></div>
          <div>
            <p className="stat-label">API del launcher</p>
            <p className="stat-value">{health?.ok ? "Conectada" : healthError ? "Sin conexión" : "Comprobando"}</p>
            <p className="stat-note">{health ? `${health.service} v${health.version}` : healthError ?? "Esperando respuesta del VPS"}</p>
          </div>
          <span className={`signal signal-${apiState}`} aria-label={`API ${apiState}`} />
        </article>
        <article className="stat-tile panel">
          <div className="stat-icon"><ShieldCheck size={20} aria-hidden="true" /></div>
          <div>
            <p className="stat-label">Autenticación</p>
            <p className="stat-value">{realmAuth === "online" ? "En línea" : realmAuth === "offline" ? "Offline" : "Sin datos"}</p>
            <p className="stat-note">{realm ? `${realm.host}:3724` : "Disponible en la app de escritorio"}</p>
          </div>
          <span className={`signal signal-${realmAuth}`} aria-label={`Autenticación ${realmAuth}`} />
        </article>
        <article className="stat-tile panel">
          <div className="stat-icon"><Swords size={20} aria-hidden="true" /></div>
          <div>
            <p className="stat-label">Mundo</p>
            <p className="stat-value">{realmWorld === "online" ? "En línea" : realmWorld === "offline" ? "Offline" : "Sin datos"}</p>
            <p className="stat-note">{realm ? `${realm.host}:8085` : "Disponible en la app de escritorio"}</p>
          </div>
          <span className={`signal signal-${realmWorld}`} aria-label={`Mundo ${realmWorld}`} />
        </article>
        <article className="stat-tile panel">
          <div className="stat-icon"><HardDrive size={20} aria-hidden="true" /></div>
          <div>
            <p className="stat-label">Cliente</p>
            <p className="stat-value">{folderName ? "Localizado" : "Sin configurar"}</p>
            <p className="stat-note">{folderName || "Elige la carpeta de tu World of Warcraft"}</p>
          </div>
          <span className={`signal signal-${folderName ? "online" : "unknown"}`} aria-label="Cliente" />
        </article>
      </div>

      <div className="two-column-grid">
        <section className="panel steps-panel">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">Primeros pasos</p>
              <h3>De la cuenta al mundo</h3>
            </div>
            <ScrollText size={20} aria-hidden="true" />
          </div>
          <ol className="steps-list">
            <li className="step done">
              <span className="step-mark"><Check size={15} aria-hidden="true" /></span>
              <div>
                <strong>Cuenta del servidor creada</strong>
                <p>Usuario <span className="inline-code">{account.username}</span>, expansión <span className="inline-code">{EXPANSION_NAMES[account.expansion] ?? "Wrath of the Lich King"}</span>.</p>
              </div>
            </li>
            <li className={`step ${gamePath ? "done" : "current"}`}>
              <span className="step-mark">{gamePath ? <Check size={15} aria-hidden="true" /> : "2"}</span>
              <div>
                <strong>Selecciona tu cliente de juego</strong>
                <p>El launcher usará esa carpeta para revisar y aplicar los parches que publique el reino.</p>
              </div>
            </li>
            <li className="step upcoming">
              <span className="step-mark">3</span>
              <div>
                <strong>Parches y tienda del reino</strong>
                <p>El canal de parches y el catálogo de monturas se conectarán desde el VPS en la siguiente fase.</p>
              </div>
            </li>
          </ol>
        </section>

        <section className="panel realm-card">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">Tu pasaporte</p>
              <h3>Cuenta del reino</h3>
            </div>
            <UserPlus size={20} aria-hidden="true" />
          </div>
          <dl className="account-facts">
            <div><dt>Usuario</dt><dd>{account.username}</dd></div>
            <div><dt>ID de cuenta</dt><dd>{account.id}</dd></div>
            <div><dt>Expansión</dt><dd>{EXPANSION_NAMES[account.expansion] ?? "Wrath of the Lich King"}</dd></div>
            <div><dt>Correo</dt><dd>{account.email || "No indicado"}</dd></div>
          </dl>
          <button type="button" className="text-link" onClick={() => onNavigate("account")}>Ver personajes y detalles <ArrowRight size={15} aria-hidden="true" /></button>
        </section>
      </div>
    </div>
  );
}

function PatchesSection({ gamePath, onChooseFolder, onNavigate }: { gamePath: string; onChooseFolder: () => void; onNavigate: (section: Section) => void }) {
  return (
    <div className="section-stack">
      <section className="page-intro">
        <p className="eyebrow">Cliente de juego</p>
        <h1>Parches del reino</h1>
        <p>El launcher descargará aquí los parches que publique el reino, verificará cada archivo y los instalará de forma atómica, con copia de seguridad para poder volver atrás.</p>
      </section>

      <div className="two-column-grid">
        <section className="panel client-card">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">Carpeta del cliente</p>
              <h3>{gamePath ? gamePath.split(/[\\/]/).filter(Boolean).slice(-1)[0] : "Sin carpeta seleccionada"}</h3>
            </div>
            <FolderOpen size={20} aria-hidden="true" />
          </div>
          <p className="folder-path">{gamePath || "Aún no has indicado dónde está tu World of Warcraft 3.3.5a."}</p>
          <div className="panel-actions">
            <button type="button" className="btn btn-primary" onClick={onChooseFolder}><FolderOpen size={16} aria-hidden="true" /> {gamePath ? "Cambiar carpeta" : "Elegir carpeta"}</button>
            <button type="button" className="btn btn-quiet" onClick={() => onNavigate("settings")}><Settings size={16} aria-hidden="true" /> Ajustes</button>
          </div>
        </section>

        <section className="panel empty-panel">
          <div className="empty-glyph"><Download size={30} aria-hidden="true" /></div>
          <p className="eyebrow">Canal de parches</p>
          <h3>Todavía no hay parches publicados</h3>
          <p>El launcher ya tiene preparada la carpeta del cliente. En cuanto el VPS publique el primer manifiesto firmado, aquí verás la versión disponible, los archivos y el botón de actualizar.</p>
          <div className="coming-list">
            <span><Check size={14} aria-hidden="true" /> Verificación SHA-256</span>
            <span><Check size={14} aria-hidden="true" /> Instalación atómica</span>
            <span><Check size={14} aria-hidden="true" /> Rollback de archivos</span>
          </div>
        </section>
      </div>
    </div>
  );
}

function ShopSection() {
  return (
    <div className="section-stack">
      <section className="page-intro">
        <p className="eyebrow">Tienda del reino</p>
        <h1>Monturas para tu leyenda</h1>
        <p>La tienda tendrá el mismo catálogo y las mismas reglas que el reino: oro del personaje, requisitos reales y ninguna compra que el servidor no pueda validar.</p>
      </section>
      <section className="panel empty-panel shop-empty">
        <div className="empty-glyph"><ShoppingBag size={32} aria-hidden="true" /></div>
        <p className="eyebrow">Próxima fase</p>
        <h3>El catálogo aún no está conectado</h3>
        <p>Estamos moviendo la tienda al launcher. Aquí aparecerán las monturas, sus requisitos de logro o Hardcore, el saldo de oro y el estado de tus compras cuando el servicio del VPS esté publicado.</p>
        <div className="coming-list">
          <span><Check size={14} aria-hidden="true" /> Compra con oro del personaje</span>
          <span><Check size={14} aria-hidden="true" /> Logros y Hardcore por personaje</span>
          <span><Check size={14} aria-hidden="true" /> Historial y auditoría de compras</span>
        </div>
      </section>
    </div>
  );
}

function AccountSection({ session, apiUrl, onLogout }: { session: AuthSession; apiUrl: string; onLogout: () => void }) {
  const [characters, setCharacters] = useState<CharacterSummary[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadCharacters = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const rows = await listCharacters(apiUrl, session.token);
      setCharacters(rows);
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setLoading(false);
    }
  }, [apiUrl, session.token]);

  useEffect(() => {
    void loadCharacters();
  }, [loadCharacters]);

  const account = session.account;
  return (
    <div className="section-stack">
      <section className="page-intro">
        <p className="eyebrow">Cuenta del servidor</p>
        <h1>Tu espacio en el reino</h1>
        <p>Estos son los datos de tu cuenta y los personajes que el servidor tiene asociados a ella.</p>
      </section>

      <div className="two-column-grid account-grid">
        <section className="panel">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">Credenciales del reino</p>
              <h3>{account.username}</h3>
            </div>
            <ShieldCheck size={21} aria-hidden="true" />
          </div>
          <dl className="account-facts">
            <div><dt>ID de cuenta</dt><dd>{account.id}</dd></div>
            <div><dt>Expansión</dt><dd>{EXPANSION_NAMES[account.expansion] ?? "Wrath of the Lich King"}</dd></div>
            <div><dt>Correo</dt><dd>{account.email || "No indicado"}</dd></div>
            <div><dt>Sesión válida hasta</dt><dd>{formatDate(session.expiresAt)}</dd></div>
          </dl>
          <div className="panel-actions">
            <button type="button" className="btn btn-quiet" onClick={onLogout}><LogOut size={16} aria-hidden="true" /> Cerrar sesión</button>
          </div>
        </section>

        <section className="panel characters-panel">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">Hojas de personaje</p>
              <h3>Personajes en el reino</h3>
            </div>
            <button type="button" className="icon-button" onClick={() => void loadCharacters()} title="Recargar personajes" aria-label="Recargar personajes" disabled={loading}>
              <RefreshCw size={17} className={loading ? "spin" : ""} aria-hidden="true" />
            </button>
          </div>
          {loading && (
            <div className="inline-state"><LoaderCircle size={18} className="spin" aria-hidden="true" /> Consultando personajes en el servidor…</div>
          )}
          {!loading && error && (
            <div className="form-error" role="alert">
              <AlertTriangle size={17} aria-hidden="true" />
              <span>{error} <button type="button" className="inline-retry" onClick={() => void loadCharacters()}>Reintentar</button></span>
            </div>
          )}
          {!loading && !error && characters && characters.length === 0 && (
            <div className="empty-inline">
              <Users size={24} aria-hidden="true" />
              <p><strong>Todavía no hay personajes.</strong> Entra al juego con esta cuenta y crea tu primer héroe.</p>
            </div>
          )}
          {!loading && !error && characters && characters.length > 0 && (
            <ul className="character-list">
              {characters.map((character) => (
                <li key={character.guid}>
                  <div className="character-rune">{character.name.slice(0, 1)}</div>
                  <div>
                    <strong>{character.name}</strong>
                    <span>Nivel {character.level} · Personaje #{character.guid}</span>
                  </div>
                  <span className={`character-presence ${character.online ? "online" : ""}`}>{character.online ? "En línea" : "Desconectado"}</span>
                </li>
              ))}
            </ul>
          )}
          {!characters && !loading && !error && <p className="small-muted">No hay datos de personajes disponibles.</p>}
        </section>
      </div>
    </div>
  );
}

function SettingsSection({ apiUrl, health, healthError, onSaveApi, onRefreshStatus, gamePath, onChooseFolder, onLogout }: {
  apiUrl: string;
  health: Health | null;
  healthError: string | null;
  onSaveApi: (value: string) => void;
  onRefreshStatus: () => void;
  gamePath: string;
  onChooseFolder: () => void;
  onLogout: () => void;
}) {
  const [draft, setDraft] = useState(apiUrl);
  useEffect(() => setDraft(apiUrl), [apiUrl]);

  return (
    <div className="section-stack">
      <section className="page-intro">
        <p className="eyebrow">Preferencias</p>
        <h1>Ajustes del launcher</h1>
        <p>La dirección de la API determina dónde se crean las cuentas y desde dónde se servirán los parches y la tienda.</p>
      </section>

      <div className="two-column-grid settings-grid">
        <section className="panel">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">Conexión</p>
              <h3>API del reino</h3>
            </div>
            <Server size={21} aria-hidden="true" />
          </div>
          <form className="settings-form" onSubmit={(event) => { event.preventDefault(); onSaveApi(normalizeBaseUrl(draft)); }}>
            <label className="field">
              <span className="field-label">URL de la API <small>https en producción</small></span>
              <div className="field-control">
                <Server size={17} aria-hidden="true" />
                <input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="https://tu-vps/launcher-api" autoComplete="url" inputMode="url" />
              </div>
            </label>
            <div className="panel-actions">
              <button type="submit" className="btn btn-primary"><Check size={16} aria-hidden="true" /> Guardar y comprobar</button>
              <button type="button" className="btn btn-quiet" onClick={onRefreshStatus}><RefreshCw size={16} aria-hidden="true" /> Reintentar</button>
            </div>
          </form>
          <div className="settings-result">
            <StatusBadge state={health?.ok ? "online" : healthError ? "offline" : "pending"} label={health?.ok ? "API conectada" : healthError ? "API sin conexión" : "Comprobando"} detail={health?.ok ? `${health.service} v${health.version}` : undefined} />
            {healthError && <p className="form-hint form-hint-warn">{healthError}</p>}
            <p className="small-muted">Dirección actual: <span className="inline-code">{apiUrl}</span></p>
          </div>
        </section>

        <section className="panel">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">Cliente local</p>
              <h3>Carpeta del juego</h3>
            </div>
            <HardDrive size={21} aria-hidden="true" />
          </div>
          <p className="folder-path">{gamePath || "No hay una carpeta de World of Warcraft seleccionada."}</p>
          <div className="panel-actions">
            <button type="button" className="btn btn-primary" onClick={onChooseFolder}><FolderOpen size={16} aria-hidden="true" /> {gamePath ? "Cambiar carpeta" : "Elegir carpeta"}</button>
          </div>
          <hr className="divider" />
          <div className="about-block">
            <p className="eyebrow">Acerca de</p>
            <p><strong>{SERVER_NAME} Launcher</strong> <span className="inline-code">v{APP_VERSION}</span></p>
            <p className="small-muted">Tauri 2 + Rust · Interfaz React. La contraseña se envía solo a la API configurada; no se guarda en disco.</p>
          </div>
          <div className="panel-actions">
            <button type="button" className="btn btn-quiet" onClick={onLogout}><LogOut size={16} aria-hidden="true" /> Cerrar sesión</button>
          </div>
        </section>
      </div>
    </div>
  );
}

function MainApp({ session, apiUrl, health, healthError, realm, gamePath, onChooseFolder, onLogout, onRefreshStatus, onSaveApi }: {
  session: AuthSession;
  apiUrl: string;
  health: Health | null;
  healthError: string | null;
  realm: RealmStatus | null;
  gamePath: string;
  onChooseFolder: () => void;
  onLogout: () => void;
  onRefreshStatus: () => void;
  onSaveApi: (value: string) => void;
}) {
  const [section, setSection] = useState<Section>("home");
  const sectionMeta: Record<Section, { label: string; subtitle: string }> = useMemo(() => ({
    home: { label: "Inicio", subtitle: "El estado de tu cuenta y del reino" },
    patches: { label: "Parches", subtitle: "Actualiza tu cliente de juego" },
    shop: { label: "Tienda", subtitle: "Monturas del reino" },
    account: { label: "Cuenta", subtitle: "Credenciales y personajes" },
    settings: { label: "Ajustes", subtitle: "Conexión y carpeta del juego" },
  }), []);

  return (
    <div className="app-shell">
      <Sidebar session={session} health={health} realm={realm} onLogout={onLogout} section={section} onNavigate={setSection} />
      <main className="main-area">
        <header className="topbar">
          <div>
            <p className="eyebrow">Forja del Reino · Panel</p>
            <h2>{sectionMeta[section].label}</h2>
            <p className="topbar-subtitle">{sectionMeta[section].subtitle}</p>
          </div>
          <div className="topbar-actions">
            <StatusBadge state={health?.ok ? "online" : healthError ? "offline" : "pending"} label={health?.ok ? "Servidor conectado" : healthError ? "Servidor sin conexión" : "Conectando"} />
            <button type="button" className="btn btn-icon-quiet" onClick={() => setSection("settings")} title="Ajustes" aria-label="Abrir ajustes"><Settings size={18} aria-hidden="true" /></button>
          </div>
        </header>
        <div className="main-content" key={section}>
          {section === "home" && <HomeSection account={session.account} health={health} healthError={healthError} realm={realm} gamePath={gamePath} onChooseFolder={onChooseFolder} onNavigate={setSection} />}
          {section === "patches" && <PatchesSection gamePath={gamePath} onChooseFolder={onChooseFolder} onNavigate={setSection} />}
          {section === "shop" && <ShopSection />}
          {section === "account" && <AccountSection session={session} apiUrl={apiUrl} onLogout={onLogout} />}
          {section === "settings" && <SettingsSection apiUrl={apiUrl} health={health} healthError={healthError} onSaveApi={onSaveApi} onRefreshStatus={onRefreshStatus} gamePath={gamePath} onChooseFolder={onChooseFolder} onLogout={onLogout} />}
        </div>
      </main>
      <button type="button" className="mobile-account-button" onClick={onLogout} aria-label="Cerrar sesión" title="Cerrar sesión"><LogOut size={18} aria-hidden="true" /></button>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Raíz                                                                       */
/* -------------------------------------------------------------------------- */

export default function App() {
  const [apiUrl, setApiUrl] = useState(() => normalizeBaseUrl(localStorage.getItem(API_STORAGE_KEY) || DEFAULT_API_BASE_URL));
  const [health, setHealth] = useState<Health | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [realm, setRealm] = useState<RealmStatus | null>(null);
  const [session, setSession] = useState<AuthSession | null>(() => readStoredSession());
  const [gamePath, setGamePath] = useState(() => localStorage.getItem(GAME_PATH_STORAGE_KEY) || "");
  const [notice, setNotice] = useState<string | null>(null);
  const [prefillUsername, setPrefillUsername] = useState("");

  const refreshStatus = useCallback(async (targetUrl = apiUrl) => {
    setHealthError(null);
    try {
      const result = await apiHealth(targetUrl);
      setHealth(result);
      if (isTauri()) {
        try {
          setRealm(await checkRealm(DEFAULT_REALM_HOST));
        } catch {
          setRealm(null);
        }
      } else {
        setRealm(null);
      }
    } catch (error) {
      setHealth(null);
      setHealthError(errorMessage(error));
    }
  }, [apiUrl]);

  useEffect(() => {
    void refreshStatus(apiUrl);
    const timer = window.setInterval(() => void refreshStatus(apiUrl), 30000);
    return () => window.clearInterval(timer);
  }, [apiUrl, refreshStatus]);

  async function handleLogin(username: string, password: string) {
    const nextSession = await loginAccount(apiUrl, username, password);
    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(nextSession));
    setSession(nextSession);
    setNotice(null);
  }

  async function handleRegister(username: string, password: string, email: string): Promise<string> {
    const account = await registerAccount(apiUrl, { username, password, email: email || undefined });
    setPrefillUsername(account.username);
    return account.username;
  }

  function handleLogout() {
    localStorage.removeItem(SESSION_STORAGE_KEY);
    setSession(null);
    setNotice(null);
  }

  async function handleChooseFolder() {
    try {
      const selected = await chooseGameDirectory();
      if (selected) {
        setGamePath(selected);
        localStorage.setItem(GAME_PATH_STORAGE_KEY, selected);
      }
    } catch (error) {
      setNotice(errorMessage(error));
    }
  }

  function handleSaveApi(value: string) {
    const normalized = normalizeBaseUrl(value);
    localStorage.setItem(API_STORAGE_KEY, normalized);
    setApiUrl(normalized);
    // La sesión pertenece al servidor anterior; no la reutilizamos contra otra API.
    if (normalized !== apiUrl) {
      localStorage.removeItem(SESSION_STORAGE_KEY);
      setSession(null);
      setNotice("Dirección de API cambiada. Inicia sesión de nuevo para crear una sesión en el nuevo servidor.");
    }
    void refreshStatus(normalized);
  }

  return (
    <>
      {session ? (
        <MainApp
          session={session}
          apiUrl={apiUrl}
          health={health}
          healthError={healthError}
          realm={realm}
          gamePath={gamePath}
          onChooseFolder={handleChooseFolder}
          onLogout={handleLogout}
          onRefreshStatus={() => void refreshStatus(apiUrl)}
          onSaveApi={handleSaveApi}
        />
      ) : (
        <AuthScreen
          apiUrl={apiUrl}
          health={health}
          healthError={healthError}
          realm={realm}
          notice={notice}
          prefillUsername={prefillUsername}
          onLogin={handleLogin}
          onRegister={handleRegister}
          onClearNotice={() => setNotice(null)}
          onCheckApi={() => void refreshStatus(apiUrl)}
        />
      )}
    </>
  );
}
