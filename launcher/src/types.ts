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

export interface PasswordResetCode {
  username: string;
  code: string;
  expiresAt: number;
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
  money: number;
  xp: number;
  xpIntoLevel: number;
  xpForNextLevel: number;
}

export interface FriendSummary {
  guid: number;
  name: string;
  level: number;
  race: number;
  class: number;
  online: boolean;
  note: string;
}

export interface FriendMessage {
  id: number;
  fromGuid: number;
  toGuid: number;
  fromName: string;
  message: string;
  status: "pending" | "delivered" | "failed" | string;
  createdAt: number;
  deliveredAt: number | null;
}

export interface CharacterAppearanceItem {
  slot: number;
  itemEntry: number;
}

export interface CharacterAppearance {
  guid: number;
  race: number;
  gender: number;
  class: number;
  skin: number;
  face: number;
  hairStyle: number;
  hairColor: number;
  facialStyle: number;
  items: CharacterAppearanceItem[];
  portraitHash: string;
}

export interface EconomySettings {
  enabled: boolean;
  name: string;
  buyRateCopper: number;
  sellRateCopper: number;
  minFoc: number;
  maxFocPerOp: number;
  iconVersion: number;
  vaultCapacity: number;
  itemTransferFeeCopper: number;
  goldSendFeeCopper: number;
}

export interface EconomyOperation {
  id: number;
  characterGuid: number;
  targetGuid?: number | null;
  itemGuid?: number | null;
  kind: string;
  amountFoc: number;
  amountCopper: number;
  feeCopper?: number;
  status: string;
  error: string | null;
  createdAt: number;
  processedAt: number | null;
}

export interface EconomyLedgerEntry {
  id: number;
  characterGuid: number;
  kind: string;
  focDelta: number;
  goldDelta: number;
  createdAt: number;
}

export interface EconomyOverview {
  settings: EconomySettings;
  wallet: { focBalance: number; focReserved: number };
  iconUrl: string | null;
  operations: EconomyOperation[];
  ledger: EconomyLedgerEntry[];
}

export interface FocWallet {
  name: string;
  balance: number;
  reserved: number;
  enabled: boolean;
  iconUrl: string | null;
}

export interface InventoryItem {
  itemGuid: number;
  itemEntry: number;
  count: number;
  bag: number;
  slot: number;
  location: string;
  name: string;
  quality: number;
  itemLevel: number;
  displayId?: number;
  icon?: string | null;
  known: boolean;
}

export interface InventoryResponse {
  character: { guid: number; name: string };
  items: InventoryItem[];
}

export interface AuctionHouseItem {
  id: number;
  houseId: number;
  itemGuid: number;
  itemEntry: number;
  count: number;
  name: string;
  quality: number;
  itemLevel: number;
  displayId?: number | null;
  iconName?: string | null;
  buyoutPrice: number;
  startBid: number;
  currentBid: number;
  endsAt: number;
  mine: boolean;
}

export interface AuctionHouseResponse {
  now: number;
  items: AuctionHouseItem[];
  readOnly: boolean;
}

export interface MarketStatus {
  writeEnabled: boolean;
  accountAllowed: boolean;
  canTrade: boolean;
}

export interface MarketOperation {
  id: number;
  action: "bid" | "buyout";
  auctionId: number;
  characterGuid: number;
  amountCopper: number;
  status: "pending" | "processing" | "completed" | "failed" | "cancelled";
  errorCode: string | null;
  errorMessage: string | null;
  resultBidCopper: number | null;
  attempts: number;
  createdAt: string | null;
  finishedAt: string | null;
}

export interface CharacterMarketStatus {
  enabled: boolean;
  accountAllowed: boolean;
  economyEnabled: boolean;
  canTrade: boolean;
  commissionBps: number;
  minPriceFocCenti: number;
  maxPriceFocCenti: number;
  minLevel: number;
  maxCharactersPerAccount: number;
}

export interface CharacterMarketSeller {
  guid: number;
  name: string;
  level: number;
  race: number;
  class: number;
  gender?: number | null;
  money: number;
  eligible: boolean;
  blocker: string | null;
}

export interface CharacterMarketListing {
  id: number;
  characterGuid: number;
  characterName: string;
  characterLevel: number;
  race?: number | null;
  class?: number | null;
  gender?: number | null;
  priceFocCenti: number;
  commissionBps: number;
  feeFocCenti: number;
  sellerNetFocCenti: number;
  mine: boolean;
  createdAt: string | null;
}

export interface CharacterMarketAppearanceItem {
  slot: number;
  itemEntry: number;
  name: string;
  quality: number;
  itemLevel: number;
  displayId?: number | null;
  iconName?: string | null;
}

export interface CharacterMarketAppearance {
  guid: number;
  race: number;
  gender: number;
  class: number;
  skin: number;
  face: number;
  hairStyle: number;
  hairColor: number;
  facialStyle: number;
  items: CharacterMarketAppearanceItem[];
  portraitHash: string;
}

export interface CharacterMarketOperation {
  id: number;
  action: "create" | "cancel" | "buy" | string;
  characterGuid: number;
  listingId: number | null;
  priceFocCenti: number;
  status: "pending" | "processing" | "completed" | "failed" | string;
  resultCode: string | null;
  resultMessage: string | null;
  attempts: number;
  createdAt: string | null;
  finishedAt: string | null;
}

export interface VaultItem {
  itemGuid: number;
  itemEntry: number;
  count: number;
  name: string;
  quality: number;
  itemLevel: number;
  displayId?: number;
  icon?: string | null;
  storedByGuid: number;
  storedAt: number;
}

export interface VaultResponse {
  capacity: number;
  used: number;
  items: VaultItem[];
}

export interface ShopRequirements {
  level: number;
  riding: number;
  raceMask: number;
  classMask: number;
  profSkill: number;
  profRank: number;
  reqKind: string;
  reqIds: number[];
  reqLabel: string;
}

export interface ShopItem {
  sku: string;
  kind: "mount" | "item_mail" | string;
  name: string;
  description: string | null;
  category: string;
  icon: string;
  displayId?: number | null;
  iconName?: string | null;
  previewDisplayId: number | null;
  priceCopper: number;
  allowGold: boolean;
  allowFoc: boolean;
  priceFoc: number;
  refId: number;
  quantity: number;
  requirements: ShopRequirements;
  enabled: boolean;
  sortOrder: number;
  owned: boolean;
  available: boolean;
  reason: string | null;
}

export interface ShopCatalogResponse {
  items: ShopItem[];
  categories: string[];
  character: CharacterSummary | null;
  shopEnabled: boolean;
  bridgeOnline: boolean;
  focEnabled: boolean;
  focName: string;
  focBuyRateCopper: number;
}

export interface TopProduct {
  sku: string;
  itemName: string;
  sold: number;
  revenueCopper: number;
  revenueFoc: number;
}

export interface AuditEntry {
  id: number;
  accountId: number;
  action: string;
  target: string | null;
  detail: string | null;
  createdAt: string | null;
}

export interface AdminDashboard {
  catalogTotal: number;
  catalogEnabled: number;
  ordersPending: number;
  ordersFailed: number;
  ordersCompleted: number;
  revenueCopper: number;
  revenueFoc: number;
  bridgeOnline: boolean;
  bridgeLastSeen: number;
  onlinePlayers: number;
  shopEnabled: boolean;
  topProducts: TopProduct[];
  recentOrders: ShopOrder[];
  audit: AuditEntry[];
}

export interface AdminSettings {
  enabled: boolean;
  mailSubject: string;
  mailBody: string;
}

export interface OrderActionResponse {
  ok: boolean;
  message: string;
}

export interface ViewerStatus {
  state: "missing" | "preparing" | "ready" | "error" | "unavailable" | string;
  baseUrl: string | null;
  message: string | null;
  cacheDir: string | null;
  fingerprint?: string | null;
  cacheVersion?: number;
}

export interface ShopOrder {
  id: number;
  guid: number;
  characterName: string;
  sku: string;
  itemName: string;
  kind: string;
  refId: number;
  quantity: number;
  priceCopper: number;
  currency: "gold" | "foc" | string;
  priceFoc: number;
  status: "pending" | "processing" | "completed" | "failed" | string;
  error: string | null;
  createdAt: string | null;
  processedAt: string | null;
}

export interface AdminPermissions {
  isAdmin: boolean;
  totpEnrolled: boolean;
  minGmlevel: number;
}

export interface AdminEnrollResponse {
  secret: string;
  otpauthUri: string;
}

export interface AdminUnlockResponse {
  adminToken: string;
  expiresAt: number;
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
  bytesPerSecond?: number;
  etaSeconds?: number;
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

export type AuthMode = "login" | "register" | "reset";
export type Section = "home" | "patches" | "shop" | "economy" | "inventory" | "account" | "settings" | "admin";
