export interface Account {
  id: number;
  username: string;
  expansion: number;
  email: string | null;
}

export interface AuthSession {
  token: string;
  expiresAt: number;
  account: Account;
}

export interface Health {
  ok: boolean;
  service: string;
  version: string;
  game: string;
  realm: string;
}

export interface RealmStatus {
  auth: boolean;
  world: boolean;
  host: string;
}

export interface CharacterSummary {
  guid: number;
  name: string;
  level: number;
  race: number;
  class: number;
  online: boolean;
  logoutTime: number;
}

export type AuthMode = "login" | "register";
export type Section = "home" | "patches" | "shop" | "account" | "settings";
