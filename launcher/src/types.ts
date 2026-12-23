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
}

export interface ReleaseFile {
  path: string;
  sha256: string;
  size: number;
}

export interface ReleaseManifest {
  schemaVersion: number;
  kind: "game" | "patch";
  profile: string;
  version: string;
  baseVersion?: string | null;
  createdAt?: string | null;
  notes?: string | null;
  files: ReleaseFile[];
  delete: string[];
}

export interface LocalState {
  profile: string;
  version: string;
  installedAt: number;
  files: Record<string, string>;
}

export interface SyncReport {
  version: string;
  downloadedFiles: number;
  networkBytes: number;
  skippedFiles: number;
  patchesApplied: string[];
  upToDate: boolean;
}

export interface DistributionProgress {
  phase: "downloading" | "verifying" | "applying" | "done" | "error" | string;
  message: string;
  version: string;
  currentFile?: string | null;
  fileIndex: number;
  fileTotal: number;
  bytesDone: number;
  totalBytes: number;
  percent: number;
}

export interface GameStatus {
  installed: boolean;
  executable?: string | null;
  version?: string | null;
  profile?: string | null;
  gamePath: string;
}

export interface LaunchResult {
  pid: number;
  autoLogin: boolean;
  message: string;
}

export type AuthMode = "login" | "register";
export type Section = "home" | "patches" | "shop" | "account" | "settings";
