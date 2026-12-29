import { API_BASE_URL } from "./constants";
import { clearSession } from "./session";

export interface Health {
  ok: boolean;
  service: string;
  version: string;
  game: string;
  realm: string;
}

export interface Account {
  id: number;
  username: string;
  expansion: number;
  email: string | null;
}

export interface Session {
  token: string;
  expiresAt: number;
  account: Account;
}

export interface CharacterSummary {
  guid: number;
  name: string;
  level: number;
  race: number;
  class: number;
  online: boolean;
  money: number;
  xpIntoLevel: number;
  xpForNextLevel: number;
}

export interface FocWallet {
  name: string;
  balance: number;
  reserved: number;
  enabled: boolean;
  iconUrl: string | null;
}

interface RequestOptions {
  method?: "GET" | "POST";
  token?: string;
  body?: unknown;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, { method = "GET", token, body }: RequestOptions = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/api/v1${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error("No se pudo contactar con el reino. Revisa tu conexión e inténtalo de nuevo.");
  }
  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (!response.ok) {
    const message = typeof (data as { error?: unknown })?.error === "string" ? (data as { error: string }).error : "No se pudo completar la operación. Inténtalo de nuevo.";
    if (response.status === 401 && token) {
      clearSession();
      window.dispatchEvent(new Event("forja-web:unauthorized"));
    }
    throw new ApiError(message, response.status);
  }
  return data as T;
}

export function getHealth(): Promise<Health> {
  return request<Health>("/health");
}

export function login(username: string, password: string): Promise<Session> {
  return request<Session>("/accounts/login", { method: "POST", body: { username, password } });
}

export function register(username: string, password: string, email?: string): Promise<Account> {
  return request<Account>("/accounts/register", { method: "POST", body: { username, password, email: email || undefined } });
}

export function listCharacters(token: string): Promise<CharacterSummary[]> {
  return request<CharacterSummary[]>("/characters", { token });
}

export function getWallet(token: string): Promise<FocWallet> {
  return request<FocWallet>("/economy/wallet", { token });
}

export function changePassword(token: string, currentPassword: string, newPassword: string): Promise<void> {
  return request<void>("/accounts/change-password", { method: "POST", token, body: { currentPassword, newPassword } });
}
