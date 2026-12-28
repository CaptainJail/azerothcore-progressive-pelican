import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import type {
  AuctionHouseResponse,
  InventoryResponse,
  VaultResponse,
  Account,
  AdminEnrollResponse,
  AdminDashboard,
  AdminPermissions,
  AdminSettings,
  AdminUnlockResponse,
  AuthSession,
  CharacterSummary,
  CharacterAppearance,
  CharacterMarketAppearance,
  CharacterMarketListing,
  CharacterMarketOperation,
  CharacterMarketSeller,
  CharacterMarketStatus,
  DistributionProgress,
  EconomyOperation,
  EconomyOverview,
  EconomySettings,
  FocWallet,
  FriendMessage,
  FriendSummary,
  GameStatus,
  Health,
  LaunchResult,
  LocalState,
  MarketOperation,
  MarketStatus,
  RealmStatus,
  ReleaseManifest,
  OrderActionResponse,
  PasswordResetCode,
  ShopCatalogResponse,
  ShopItem,
  ShopOrder,
  SyncReport,
  ViewerStatus,
} from "./types";
import { normalizeCharacterAppearance, normalizeMarketAppearance } from "./utils/characterAppearance";

const env = import.meta.env;
export const DEFAULT_API_BASE_URL = (env.VITE_API_BASE_URL || "https://coolify.weepluz.online/launcher-api").replace(/\/+$/, "");
export const DEFAULT_REALM_HOST = env.VITE_REALM_HOST || "5.252.52.67";
export const DEFAULT_GAME_PROFILE = "wow-wotlk-3.3.5a";
export const API_STORAGE_KEY = "forja.apiUrl";
export const SESSION_STORAGE_KEY = "forja.session";
export const GAME_PATH_STORAGE_KEY = "forja.gamePath";

export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function normalizeBaseUrl(value: string): string {
  const trimmed = value.trim().replace(/\/+$/, "");
  if (!trimmed) return DEFAULT_API_BASE_URL;
  if (!/^https?:\/\//i.test(trimmed)) return `http://${trimmed}`;
  return trimmed;
}

function messageFrom(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error) return String((error as { message: unknown }).message);
  return "No se pudo completar la operación.";
}

class LauncherApiError extends Error {
  status: number | null;
  constructor(message: string, status: number | null = null) {
    super(message);
    this.name = "LauncherApiError";
    this.status = status;
  }
}

async function parseResponse<T>(response: Response): Promise<T> {
  const text = await response.text();
  let data: unknown = null;
  let parsed = false;
  if (text) {
    try {
      data = JSON.parse(text);
      parsed = true;
    } catch {
      // Se informa abajo: un 2xx sin JSON no puede tratarse como éxito.
    }
  }
  if (!response.ok) {
    const error = parsed && data && typeof data === "object" && "error" in data ? String((data as { error: unknown }).error) : "";
    throw new LauncherApiError(error || `El servidor respondió ${response.status}.`, response.status);
  }
  if (!parsed || data === null) {
    throw new LauncherApiError("El servidor devolvió una respuesta no válida. Comprueba el estado de la operación antes de reintentar.");
  }
  return data as T;
}

async function browserRequest<T>(baseUrl: string, path: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 25000);
  try {
    const response = await fetch(`${baseUrl}${path}`, { ...init, signal: controller.signal });
    if (response.status === 401) {
      // Solo las peticiones autenticadas disparan el cierre de sesión global.
      const headers = new Headers(init?.headers);
      if (headers.has("Authorization")) window.dispatchEvent(new Event("forja:unauthorized"));
    }
    return await parseResponse<T>(response);
  } catch (error) {
    if (error instanceof LauncherApiError) throw error;
    if (controller.signal.aborted) {
      throw new LauncherApiError("El servidor tardó demasiado. La operación puede haberse registrado: actualiza el estado antes de reintentarla.");
    }
    throw new Error("No se pudo contactar con el servicio del launcher. Comprueba tu conexión e inténtalo de nuevo.");
  } finally {
    window.clearTimeout(timeout);
  }
}

async function tauriCall<T>(command: string, args: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (error) {
    throw new Error(messageFrom(error));
  }
}

export async function apiHealth(baseUrl: string): Promise<Health> {
  if (isTauri()) return tauriCall<Health>("api_health", { baseUrl });
  return browserRequest<Health>(baseUrl, "/api/v1/health");
}

export async function checkRealm(host: string): Promise<RealmStatus> {
  if (!isTauri()) {
    // En navegador no se pueden abrir sockets TCP; la API responderá por el estado del reino.
    return { auth: false, world: false, host };
  }
  return tauriCall<RealmStatus>("check_realm", { host });
}

export interface RegisterInput {
  username: string;
  password: string;
  email?: string;
}

export async function registerAccount(baseUrl: string, input: RegisterInput): Promise<Account> {
  if (isTauri()) {
    return tauriCall<Account>("register_account", {
      baseUrl,
      username: input.username,
      password: input.password,
      email: input.email || null,
    });
  }
  return browserRequest<Account>(baseUrl, "/api/v1/accounts/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function loginAccount(baseUrl: string, username: string, password: string): Promise<AuthSession> {
  if (isTauri()) {
    return tauriCall<AuthSession>("login_account", { baseUrl, username, password });
  }
  return browserRequest<AuthSession>(baseUrl, "/api/v1/accounts/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
}

export async function logoutAccount(baseUrl: string, token: string): Promise<{ ok: boolean }> {
  if (isTauri()) return tauriCall<{ ok: boolean }>("logout_account", { baseUrl, token });
  return browserRequest<{ ok: boolean }>(baseUrl, "/api/v1/accounts/logout", {
    method: "POST",
    headers: authHeaders(token),
  });
}

export async function changePassword(baseUrl: string, token: string, currentPassword: string, newPassword: string): Promise<{ ok: boolean }> {
  return browserRequest<{ ok: boolean }>(baseUrl, "/api/v1/accounts/change-password", {
    method: "POST",
    headers: { ...authHeaders(token), "Content-Type": "application/json" },
    body: JSON.stringify({ currentPassword, newPassword }),
  });
}

export async function resetPassword(baseUrl: string, username: string, code: string, newPassword: string): Promise<{ ok: boolean }> {
  return browserRequest<{ ok: boolean }>(baseUrl, "/api/v1/accounts/reset-password", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, code, newPassword }),
  });
}

export async function listCharacters(baseUrl: string, token: string): Promise<CharacterSummary[]> {
  if (isTauri()) return tauriCall<CharacterSummary[]>("list_characters", { baseUrl, token });
  return browserRequest<CharacterSummary[]>(baseUrl, "/api/v1/characters", {
    headers: { Authorization: `Bearer ${token}` },
  });
}

export async function getFriends(baseUrl: string, token: string, characterGuid: number): Promise<FriendSummary[]> {
  return browserRequest<FriendSummary[]>(baseUrl, `/api/v1/friends?character_guid=${characterGuid}`, {
    headers: authHeaders(token),
  });
}

export async function getCharacterAppearance(baseUrl: string, token: string, characterGuid: number): Promise<CharacterAppearance> {
  const raw = await browserRequest<Partial<CharacterAppearance>>(baseUrl, `/api/v1/characters/${characterGuid}/appearance`, {
    headers: authHeaders(token),
  });
  return normalizeCharacterAppearance(raw);
}

export async function getEconomyOverview(baseUrl: string, token: string): Promise<EconomyOverview> {
  return browserRequest<EconomyOverview>(baseUrl, "/api/v1/economy/overview", { headers: authHeaders(token) });
}

export async function exchangeFoc(baseUrl: string, token: string, characterGuid: number, direction: "gold_to_foc" | "foc_to_gold", focAmount: number, expectedCopper: number): Promise<EconomyOperation> {
  return browserRequest<EconomyOperation>(baseUrl, "/api/v1/economy/exchange", {
    method: "POST",
    headers: { ...authHeaders(token), "Content-Type": "application/json" },
    body: JSON.stringify({ characterGuid, direction, focAmount, expectedCopper }),
  });
}

export function economyIconUrl(baseUrl: string, iconUrl: string | null): string | null {
  if (!iconUrl) return null;
  return /^https?:\/\//.test(iconUrl) ? iconUrl : `${baseUrl.replace(/\/+$/, "")}${iconUrl}`;
}

export async function getFocWallet(baseUrl: string, token: string): Promise<FocWallet> {
  return browserRequest<FocWallet>(baseUrl, "/api/v1/economy/wallet", { headers: authHeaders(token) });
}
export async function getAdminEconomySettings(baseUrl: string, token: string, adminToken: string): Promise<EconomySettings> {
  return browserRequest<EconomySettings>(baseUrl, "/api/v1/admin/economy/settings", { headers: authHeaders(token, adminToken) });
}

export async function saveAdminEconomySettings(baseUrl: string, token: string, adminToken: string, settings: Omit<EconomySettings, "iconVersion">): Promise<EconomySettings> {
  return browserRequest<EconomySettings>(baseUrl, "/api/v1/admin/economy/settings", {
    method: "POST",
    headers: { ...authHeaders(token, adminToken), "Content-Type": "application/json" },
    body: JSON.stringify(settings),
  });
}

export async function uploadAdminEconomyIcon(baseUrl: string, token: string, adminToken: string, pngBase64: string): Promise<{ ok: boolean; iconUrl: string }> {
  return browserRequest<{ ok: boolean; iconUrl: string }>(baseUrl, "/api/v1/admin/economy/icon", {
    method: "POST",
    headers: { ...authHeaders(token, adminToken), "Content-Type": "application/json" },
    body: JSON.stringify({ pngBase64 }),
  });
}

export async function getFriendMessages(baseUrl: string, token: string, characterGuid: number, friendGuid: number): Promise<FriendMessage[]> {
  return browserRequest<FriendMessage[]>(baseUrl, `/api/v1/friends/messages?character_guid=${characterGuid}&friend_guid=${friendGuid}`, {
    headers: authHeaders(token),
  });
}

export async function sendFriendMessage(baseUrl: string, token: string, characterGuid: number, friendGuid: number, message: string): Promise<{ id: number; status: string }> {
  return browserRequest<{ id: number; status: string }>(baseUrl, "/api/v1/friends/messages", {
    method: "POST",
    headers: { ...authHeaders(token), "Content-Type": "application/json" },
    body: JSON.stringify({ characterGuid, friendGuid, message }),
  });
}

/* ------------------------------ Distribución ------------------------------ */

export async function getLatestGame(baseUrl: string, profile: string): Promise<ReleaseManifest | null> {
  if (isTauri()) return tauriCall<ReleaseManifest | null>("game_latest", { baseUrl, profile });
  try {
    const response = await fetch(`${baseUrl}/api/v1/distribution/${encodeURIComponent(profile)}/latest-game`);
    if (response.status === 404) return null;
    return parseResponse<ReleaseManifest>(response);
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : "No se pudo consultar el juego publicado.");
  }
}

export async function getGamePatches(baseUrl: string, profile: string): Promise<ReleaseManifest[]> {
  if (isTauri()) return tauriCall<ReleaseManifest[]>("game_patches", { baseUrl, profile });
  return browserRequest<ReleaseManifest[]>(baseUrl, `/api/v1/distribution/${encodeURIComponent(profile)}/patches`);
}

export async function getGameState(targetDir: string): Promise<LocalState | null> {
  if (!isTauri() || !targetDir) return null;
  return tauriCall<LocalState | null>("game_state", { targetDir });
}

export async function installGame(baseUrl: string, profile: string, targetDir: string): Promise<SyncReport> {
  if (!isTauri()) throw new Error("La descarga del juego solo está disponible en la aplicación de escritorio.");
  return tauriCall<SyncReport>("install_game", { baseUrl, profile, targetDir });
}

export async function updateGame(baseUrl: string, profile: string, targetDir: string): Promise<SyncReport> {
  if (!isTauri()) throw new Error("La actualización del juego solo está disponible en la aplicación de escritorio.");
  return tauriCall<SyncReport>("update_game", { baseUrl, profile, targetDir });
}

export async function subscribeDistributionProgress(handler: (progress: DistributionProgress) => void): Promise<() => void> {
  if (!isTauri()) return () => undefined;
  return listen<DistributionProgress>("distribution-progress", (event) => handler(event.payload));
}

/* ------------------------- Juego instalado / lanzar ------------------------ */

export async function getGameStatus(gamePath: string): Promise<GameStatus> {
  if (!isTauri() || !gamePath) return { installed: false, executable: null, version: null, profile: null, gamePath };
  return tauriCall<GameStatus>("game_status", { gamePath });
}

export async function getDefaultGamePath(): Promise<string | null> {
  if (!isTauri()) return null;
  return tauriCall<string | null>("game_default_path", {});
}

export async function saveGameCredentials(username: string, password: string): Promise<void> {
  if (!isTauri()) return;
  await tauriCall<void>("save_game_credentials", { username, password });
}

export async function forgetGameCredentials(username: string): Promise<void> {
  if (!isTauri()) return;
  await tauriCall<void>("forget_game_credentials", { username });
}

export async function launchGame(gamePath: string, username: string, password: string | null): Promise<LaunchResult> {
  if (!isTauri()) throw new Error("El botón Jugar solo está disponible en la aplicación de escritorio.");
  return tauriCall<LaunchResult>("launch_game", { gamePath, username, password });
}

/* ------------------------------- Tienda ---------------------------------- */

function authHeaders(token: string, adminToken?: string): Record<string, string> {
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (adminToken) headers["X-Admin-Token"] = adminToken;
  return headers;
}

export async function getShopCatalog(baseUrl: string, token: string, guid: number | null): Promise<ShopCatalogResponse> {
  const query = guid ? `?character_guid=${guid}` : "";
  return browserRequest<ShopCatalogResponse>(baseUrl, `/api/v1/shop/catalog${query}`, { headers: authHeaders(token) });
}

export async function createShopOrder(baseUrl: string, token: string, guid: number, sku: string, currency: "gold" | "foc", expectedPriceCopper: number, expectedPriceFocCenti: number): Promise<ShopOrder> {
  return browserRequest<ShopOrder>(baseUrl, "/api/v1/shop/orders", {
    method: "POST",
    headers: { ...authHeaders(token), "Content-Type": "application/json" },
    body: JSON.stringify({ guid, sku, currency, expectedPriceCopper, expectedPriceFocCenti }),
  });
}

export async function getShopOrder(baseUrl: string, token: string, id: number): Promise<ShopOrder> {
  return browserRequest<ShopOrder>(baseUrl, `/api/v1/shop/orders/${id}`, { headers: authHeaders(token) });
}

export async function listShopOrders(baseUrl: string, token: string, guid?: number | null): Promise<ShopOrder[]> {
  const query = guid ? `?guid=${guid}` : "";
  return browserRequest<ShopOrder[]>(baseUrl, `/api/v1/shop/orders${query}`, { headers: authHeaders(token) });
}

/* --------------------------- Administración ------------------------------ */

export async function getAccountPermissions(baseUrl: string, token: string): Promise<AdminPermissions> {
  return browserRequest<AdminPermissions>(baseUrl, "/api/v1/account/permissions", { headers: authHeaders(token) });
}

export async function adminEnroll(baseUrl: string, token: string, password: string, enrollmentCode: string): Promise<AdminEnrollResponse> {
  return browserRequest<AdminEnrollResponse>(baseUrl, "/api/v1/admin/enroll", {
    method: "POST",
    headers: { ...authHeaders(token), "Content-Type": "application/json" },
    body: JSON.stringify({ password, enrollmentCode }),
  });
}

export async function adminUnlock(baseUrl: string, token: string, password: string, totp: string): Promise<AdminUnlockResponse> {
  return browserRequest<AdminUnlockResponse>(baseUrl, "/api/v1/admin/unlock", {
    method: "POST",
    headers: { ...authHeaders(token), "Content-Type": "application/json" },
    body: JSON.stringify({ password, totp }),
  });
}

export async function getAdminCatalog(baseUrl: string, token: string, adminToken: string): Promise<ShopItem[]> {
  return browserRequest<ShopItem[]>(baseUrl, "/api/v1/admin/catalog", { headers: authHeaders(token, adminToken) });
}

export async function saveAdminCatalogItem(baseUrl: string, token: string, adminToken: string, item: Record<string, unknown>): Promise<ShopItem> {
  return browserRequest<ShopItem>(baseUrl, "/api/v1/admin/catalog", {
    method: "POST",
    headers: { ...authHeaders(token, adminToken), "Content-Type": "application/json" },
    body: JSON.stringify(item),
  });
}

export async function getAdminOrders(baseUrl: string, token: string, adminToken: string): Promise<ShopOrder[]> {
  return browserRequest<ShopOrder[]>(baseUrl, "/api/v1/admin/orders", { headers: authHeaders(token, adminToken) });
}

export async function getAdminDashboard(baseUrl: string, token: string, adminToken: string): Promise<AdminDashboard> {
  return browserRequest<AdminDashboard>(baseUrl, "/api/v1/admin/dashboard", { headers: authHeaders(token, adminToken) });
}

export async function generatePasswordResetCode(baseUrl: string, token: string, adminToken: string, username: string): Promise<PasswordResetCode> {
  return browserRequest<PasswordResetCode>(baseUrl, "/api/v1/admin/accounts/reset-code", {
    method: "POST",
    headers: { ...authHeaders(token, adminToken), "Content-Type": "application/json" },
    body: JSON.stringify({ username }),
  });
}

export async function getAdminSettings(baseUrl: string, token: string, adminToken: string): Promise<AdminSettings> {
  return browserRequest<AdminSettings>(baseUrl, "/api/v1/admin/settings", { headers: authHeaders(token, adminToken) });
}

export async function saveAdminSettings(baseUrl: string, token: string, adminToken: string, settings: AdminSettings): Promise<AdminSettings> {
  return browserRequest<AdminSettings>(baseUrl, "/api/v1/admin/settings", {
    method: "POST",
    headers: { ...authHeaders(token, adminToken), "Content-Type": "application/json" },
    body: JSON.stringify(settings),
  });
}

export async function adminRetryOrder(baseUrl: string, token: string, adminToken: string, id: number): Promise<OrderActionResponse> {
  return browserRequest<OrderActionResponse>(baseUrl, `/api/v1/admin/orders/${id}/retry`, { method: "POST", headers: authHeaders(token, adminToken) });
}

export async function adminCancelOrder(baseUrl: string, token: string, adminToken: string, id: number): Promise<OrderActionResponse> {
  return browserRequest<OrderActionResponse>(baseUrl, `/api/v1/admin/orders/${id}/cancel`, { method: "POST", headers: authHeaders(token, adminToken) });
}

export async function adminDeleteCatalogItem(baseUrl: string, token: string, adminToken: string, sku: string): Promise<OrderActionResponse> {
  return browserRequest<OrderActionResponse>(baseUrl, `/api/v1/admin/catalog/${encodeURIComponent(sku)}`, { method: "DELETE", headers: authHeaders(token, adminToken) });
}

export async function adminBulkCatalog(baseUrl: string, token: string, adminToken: string, skus: string[], enabled: boolean): Promise<OrderActionResponse> {
  return browserRequest<OrderActionResponse>(baseUrl, "/api/v1/admin/catalog/bulk", {
    method: "POST",
    headers: { ...authHeaders(token, adminToken), "Content-Type": "application/json" },
    body: JSON.stringify({ skus, enabled }),
  });
}

export async function adminRenameCategory(baseUrl: string, token: string, adminToken: string, from: string, to: string): Promise<OrderActionResponse> {
  return browserRequest<OrderActionResponse>(baseUrl, "/api/v1/admin/categories/rename", {
    method: "POST",
    headers: { ...authHeaders(token, adminToken), "Content-Type": "application/json" },
    body: JSON.stringify({ from, to }),
  });
}

/* ------------------------- Vista previa 3D local ------------------------- */

export async function getViewerStatus(gamePath: string): Promise<ViewerStatus> {
  if (!isTauri()) return { state: "unavailable", baseUrl: null, message: "La vista 3D solo está disponible en la aplicación de escritorio.", cacheDir: null };
  return tauriCall<ViewerStatus>("viewer_status", { gamePath });
}

export async function prepareViewer(gamePath: string): Promise<ViewerStatus> {
  if (!isTauri()) return { state: "unavailable", baseUrl: null, message: "La vista 3D solo está disponible en la aplicación de escritorio.", cacheDir: null };
  return tauriCall<ViewerStatus>("viewer_prepare", { gamePath });
}

export async function chooseGameDirectory(): Promise<string | null> {
  if (!isTauri()) {
    throw new Error("La selección de carpeta solo está disponible en la aplicación de escritorio.");
  }
  try {
    const selected = await open({
      directory: true,
      multiple: false,
      title: "Selecciona la carpeta de World of Warcraft",
    });
    return typeof selected === "string" ? selected : null;
  } catch (error) {
    throw new Error(messageFrom(error));
  }
}

/** Cancela la instalación/actualización en curso (el comando nativo comprueba la bandera en cada paso). */
export async function cancelGameOperation(): Promise<void> {
  if (!isTauri()) return;
  await tauriCall<unknown>("cancel_game_operation", {});
}

// La sesión se guarda con el token fuera de localStorage cuando existe almacén seguro (keyring de Windows).
// En navegador (desarrollo) se mantiene el formato anterior para no romper el flujo local.

export async function loadStoredSession(): Promise<AuthSession | null> {
  let parsed: AuthSession | null = null;
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    parsed = JSON.parse(raw) as AuthSession;
  } catch {
    return null;
  }
  if (!parsed || !parsed.account || typeof parsed.expiresAt !== "number" || parsed.expiresAt * 1000 < Date.now()) {
    await clearStoredSession();
    return null;
  }
  if (!isTauri()) {
    if (!parsed.token) {
      await clearStoredSession();
      return null;
    }
    return parsed;
  }
  let token: string | null = null;
  try {
    token = await invoke<string | null>("load_session_token");
  } catch {
    token = null;
  }
  if (!token && parsed.token) {
    // Migración desde la sesión antigua que guardaba el token en localStorage.
    token = parsed.token;
    try {
      await invoke("save_session_token", { token });
    } catch {
      return parsed;
    }
  }
  if (!token) {
    await clearStoredSession();
    return null;
  }
  if (parsed.token) {
    try {
      localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify({ ...parsed, token: "" }));
    } catch {
      // Sin localStorage: la sesión sigue viva en memoria.
    }
  }
  return { ...parsed, token };
}

export async function storeSession(session: AuthSession): Promise<void> {
  if (!isTauri()) {
    try {
      localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
    } catch {
      // Cuota llena: la sesión sigue en memoria.
    }
    return;
  }
  try {
    await invoke("save_session_token", { token: session.token });
    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify({ ...session, token: "" }));
  } catch {
    // Si el almacén seguro falla, conserva el comportamiento anterior para no bloquear el acceso.
    try {
      localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
    } catch {
      // Sin localStorage.
    }
  }
}

export async function clearStoredSession(): Promise<void> {
  try {
    localStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // Sin localStorage.
  }
  if (!isTauri()) return;
  try {
    await invoke("clear_session_token");
  } catch {
    // Sin almacén seguro.
  }
}

export async function getCharacterInventory(baseUrl: string, token: string, characterGuid: number): Promise<InventoryResponse> {
  return browserRequest<InventoryResponse>(baseUrl, `/api/v1/characters/${characterGuid}/inventory`, { headers: authHeaders(token) });
}

export async function getAuctionHouse(baseUrl: string, token: string, query = ""): Promise<AuctionHouseResponse> {
  const search = query.trim() ? `?q=${encodeURIComponent(query.trim())}` : "";
  return browserRequest<AuctionHouseResponse>(baseUrl, `/api/v1/auction-house${search}`, { headers: authHeaders(token) });
}

export async function getMarketStatus(baseUrl: string, token: string): Promise<MarketStatus> {
  return browserRequest<MarketStatus>(baseUrl, "/api/v1/market/status", { headers: authHeaders(token) });
}

export interface MarketOrderInput {
  characterGuid: number;
  amountCopper: number;
  expectedCurrentBid: number;
  expectedBuyout: number;
  idempotencyKey: string;
}

export async function submitMarketOrder(baseUrl: string, token: string, auctionId: number, action: "bid" | "buyout", input: MarketOrderInput): Promise<MarketOperation> {
  return browserRequest<MarketOperation>(baseUrl, `/api/v1/market/auctions/${auctionId}/${action === "bid" ? "bids" : "buyout"}`, {
    method: "POST",
    headers: { ...authHeaders(token), "Content-Type": "application/json" },
    body: JSON.stringify({
      characterGuid: input.characterGuid,
      amountCopper: input.amountCopper,
      expectedCurrentBid: input.expectedCurrentBid,
      expectedBuyout: input.expectedBuyout,
      idempotencyKey: input.idempotencyKey,
    }),
  });
}

export async function getMarketOperation(baseUrl: string, token: string, operationId: number): Promise<MarketOperation> {
  return browserRequest<MarketOperation>(baseUrl, `/api/v1/market/operations/${operationId}`, { headers: authHeaders(token) });
}

export async function getCharacterMarketStatus(baseUrl: string, token: string): Promise<CharacterMarketStatus> {
  return browserRequest<CharacterMarketStatus>(baseUrl, "/api/v1/character-market/status", { headers: authHeaders(token) });
}

export async function getCharacterMarketSellers(baseUrl: string, token: string): Promise<CharacterMarketSeller[]> {
  return browserRequest<{ characters: CharacterMarketSeller[] }>(baseUrl, "/api/v1/character-market/characters", { headers: authHeaders(token) }).then((result) => result.characters ?? []);
}

export async function getCharacterMarketListings(baseUrl: string, token: string): Promise<CharacterMarketListing[]> {
  return browserRequest<{ listings: CharacterMarketListing[] }>(baseUrl, "/api/v1/character-market/listings", { headers: authHeaders(token) }).then((result) => result.listings ?? []);
}

/** Apariencia y equipo puesto de una publicación activa (propia o de otro jugador). */
export async function getCharacterMarketAppearance(baseUrl: string, token: string, listingId: number): Promise<CharacterMarketAppearance> {
  const raw = await browserRequest<Partial<CharacterMarketAppearance>>(baseUrl, `/api/v1/character-market/listings/${listingId}/appearance`, {
    headers: authHeaders(token),
  });
  return normalizeMarketAppearance(raw);
}

export async function createCharacterMarketListing(baseUrl: string, token: string, characterGuid: number, priceFocCenti: number, idempotencyKey: string): Promise<CharacterMarketOperation> {
  return browserRequest<CharacterMarketOperation>(baseUrl, "/api/v1/character-market/listings", {
    method: "POST",
    headers: { ...authHeaders(token), "Content-Type": "application/json" },
    body: JSON.stringify({ characterGuid, priceFocCenti, idempotencyKey }),
  });
}

export async function cancelCharacterMarketListing(baseUrl: string, token: string, listingId: number, idempotencyKey: string): Promise<CharacterMarketOperation> {
  return browserRequest<CharacterMarketOperation>(baseUrl, `/api/v1/character-market/listings/${listingId}/cancel`, {
    method: "POST",
    headers: { ...authHeaders(token), "Content-Type": "application/json" },
    body: JSON.stringify({ idempotencyKey }),
  });
}

export async function buyCharacterMarketListing(baseUrl: string, token: string, listingId: number, expectedPriceCenti: number, idempotencyKey: string): Promise<CharacterMarketOperation> {
  return browserRequest<CharacterMarketOperation>(baseUrl, `/api/v1/character-market/listings/${listingId}/buy`, {
    method: "POST",
    headers: { ...authHeaders(token), "Content-Type": "application/json" },
    body: JSON.stringify({ expectedPriceCenti, idempotencyKey }),
  });
}

export async function getCharacterMarketOperation(baseUrl: string, token: string, operationId: number): Promise<CharacterMarketOperation> {
  return browserRequest<CharacterMarketOperation>(baseUrl, `/api/v1/character-market/operations/${operationId}`, { headers: authHeaders(token) });
}

export async function getVault(baseUrl: string, token: string): Promise<VaultResponse> {
  return browserRequest<VaultResponse>(baseUrl, "/api/v1/economy/vault", { headers: authHeaders(token) });
}

export async function depositToVault(baseUrl: string, token: string, characterGuid: number, itemGuid: number): Promise<{ id: number; status: string }> {
  return browserRequest<{ id: number; status: string }>(baseUrl, "/api/v1/economy/vault/deposit", { method: "POST", headers: { ...authHeaders(token), "Content-Type": "application/json" }, body: JSON.stringify({ characterGuid, itemGuid }) });
}

export async function withdrawFromVault(baseUrl: string, token: string, characterGuid: number, itemGuid: number): Promise<{ id: number; status: string }> {
  return browserRequest<{ id: number; status: string }>(baseUrl, "/api/v1/economy/vault/withdraw", { method: "POST", headers: { ...authHeaders(token), "Content-Type": "application/json" }, body: JSON.stringify({ characterGuid, itemGuid }) });
}

export async function transferItem(baseUrl: string, token: string, characterGuid: number, targetName: string, itemGuid: number): Promise<{ id: number; status: string; targetName: string; feeCopper: number }> {
  return browserRequest(baseUrl, "/api/v1/economy/items/transfer", { method: "POST", headers: { ...authHeaders(token), "Content-Type": "application/json" }, body: JSON.stringify({ characterGuid, targetName, itemGuid }) });
}

export async function sendGold(baseUrl: string, token: string, characterGuid: number, targetName: string, amountCopper: number, expectedFeeCopper: number): Promise<{ id: number; status: string; targetName: string; feeCopper: number }> {
  return browserRequest(baseUrl, "/api/v1/economy/gold/send", { method: "POST", headers: { ...authHeaders(token), "Content-Type": "application/json" }, body: JSON.stringify({ characterGuid, targetName, amountCopper, expectedFeeCopper }) });
}
