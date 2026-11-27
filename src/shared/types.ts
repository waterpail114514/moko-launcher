export type Loader = 'vanilla' | 'fabric' | 'forge' | 'neoforge' | 'quilt'
export type MemoryMode = 'auto' | 'manual'
export type InstanceMemoryMode = MemoryMode | 'inherit'
export interface MemoryAllocation {
  mode: MemoryMode
  inherited: boolean
  maxMemory: number
  targetMemory: number
  totalMemory: number
  availableMemory: number
  reservedMemory: number
  modCount: number
  limited: boolean
  javaLimited: boolean
}
export type ContentKind = 'mods' | 'resourcepacks' | 'shaderpacks'
export type MultiplayerFileSource =
  | { provider: 'modrinth'; projectId: string; versionId: string }
  | { provider: 'curseforge'; projectId: number; fileId: number }
  | { provider: 'https'; url: string }
  | { provider: 'modmind'; projectId: string; fileId: string; artifact?: string }
export interface MultiplayerFile {
  path: string
  requires?: string[]
  sha256?: string
  sha512?: string
  sha1?: string
  source: MultiplayerFileSource
}
export interface MultiplayerRelease {
  schemaVersion: 1
  releaseId: string
  minecraft: string
  loader: Loader
  loaderVersion?: string
  requiredMods: MultiplayerFile[]
  optionalMods: MultiplayerFile[]
  requiredFiles: MultiplayerFile[]
  optionalFiles: MultiplayerFile[]
  clientPack?: { mode: 'required' | 'optional'; file: MultiplayerFile }
}
export interface ServerCard {
  schemaVersion: 1
  id: string
  name: string
  address: string
  releaseUrl?: string
  description?: string
  minecraft?: string
  compatibleVersions?: string[]
  loader?: Loader
  loaderVersion?: string
  software?: { name: string; version?: string }
}
export interface SavedServer {
  key: string
  card: ServerCard
  url?: string
  favorite?: boolean
  lastPlayed?: number
  instanceId?: string
}
export interface PublishedServer {
  card: ServerCard
  url: string
}
export interface PublicRoom {
  code: string
  name: string
  minecraft: string
  loader: Loader
  players: number
  releaseUrl?: string
  node?: string
  expiresAt: number
}
export interface ManagedServer {
  card: ServerCard
  ownerAccountId: string
  admins: string[]
  revision: number
  verifiedAt: number
  published: boolean
}
export interface ServerClaim {
  claimId: string
  challenge: string
  address: string
  expiresAt: number
}
export interface OnlineDirectory {
  servers: PublishedServer[]
  rooms: PublicRoom[]
  roomsAvailable: boolean
  serversAvailable: boolean
  publishingAvailable: boolean
  stale?: boolean
}
export interface FriendRoom {
  role: 'host' | 'guest'
  phase: 'preparing' | 'scanning' | 'connecting' | 'ready' | 'error'
  transport?: 'direct' | 'relay'
  code?: string
  address?: string
  releaseUrl?: string
  node?: string
  members?: string[]
  error?: string
}
export interface LocalGameDirectory {
  root: string
  versionCount: number
  available?: boolean
  checkedAt?: number
}
export interface Instance {
  id: string
  name: string
  minecraft: string
  loader: Loader
  loaderVersion?: string
  versionId?: string
  resourceRoot?: string
  origin?: 'local'
  local?: { gamePath: string }
  unavailable?: string
  artwork?: { cover?: string; icon?: string; project?: string }
  status: 'new' | 'ready' | 'error'
  createdAt: number
  lastPlayed?: number
  playTime: number
  favorite: boolean
  memory: number
  memoryMode?: InstanceMemoryMode
  width: number
  height: number
  javaPath?: string
  jvmArgs: string[]
  source?: { projectId: string; versionId: string }
  multiplayer?: { profile: string; temporary?: boolean; pid?: number }
  installedFiles?: Record<string, { projectId: string; versionId: string; hash: string }>
  communityFiles?: Record<string, { projectId: string; fileId: string; artifact: string; hash: string }>
  communityPack?: { projectId: string; fileId: string; artifact: string; hash: string }
  contentInstall?: {
    kind: 'resource' | 'communityInstall'
    input: Record<string, unknown>
    complete: boolean
  }
  pack?: {
    kind: 'importPack' | 'remotePack'
    input: Record<string, unknown>
    complete: boolean
  }
}
export interface DeviceLogin {
  code: string
  url: string
  expiresIn: number
  copied?: boolean
  browserOpened?: boolean
  presentationError?: string
}
export interface Account {
  id: string
  name: string
  uuid: string
  kind: 'offline' | 'microsoft'
  expiresAt?: number
  source?: 'pcl'
  syncedAt?: number
  skin?: { file: string; model: 'classic' | 'slim'; source: 'local' | 'official' }
}
export interface PclAccountPreview {
  name: string
  uuid: string
  expiresAt: number
  expired: boolean
  skinPreview?: string
}
export interface GameGpu {
  id: string
  name: string
}
export interface Settings {
  theme: 'light' | 'dark' | 'system'
  themePreset?: 'moko' | import('./vendor/modmind/appTheme').ThemePreset
  customThemeColors?: import('./vendor/modmind/appTheme').CustomThemeColors
  background?: import('./vendor/modmind/appTheme').AppBackground
  memory: number
  memoryMode?: MemoryMode
  gameGpu?: string
  downloadSource: 'auto' | 'official' | 'mirror'
  javaPaths: string[]
  closeOnLaunch: boolean
  enableMcp: boolean
  mcpPort: number
}
export interface Job {
  id: string
  title: string
  kind: string
  instanceId?: string
  input: Record<string, unknown>
  status: 'queued' | 'running' | 'success' | 'failed' | 'cancelled'
  detail: string
  progress: number
  total: number
  createdAt: number
  finishedAt?: number
  error?: string
}
export interface LogLine {
  time: number
  level: 'info' | 'error' | 'warn'
  text: string
  instanceId?: string
}
export interface AppState {
  schema: 1
  instances: Instance[]
  accounts: Account[]
  selectedAccount?: string
  selectedInstance?: string
  settings: Settings
  jobs: Job[]
  localDirectories?: LocalGameDirectory[]
  dismissedLocalGames?: { root: string; version: string }[]
  servers?: SavedServer[]
}
export interface ModMindAccount {
  phase: 'signedOut' | 'waiting' | 'connected'
  accountId?: string
  deviceId?: string
  name?: string
  nativeLogin?: boolean
  avatarUrl?: string
  avatarFrameUrl?: string
  helperExpiresAt?: string
  code?: string
  expiresAt?: string
  error?: string
}
export interface Snapshot extends AppState {
  root: string
  version: string
  running: Record<string, { pid?: number; startedAt: number; maxMemory?: number }>
  logs: LogLine[]
  java: JavaInfo[]
  javaStatus?: 'idle' | 'scanning' | 'ready'
  scanningLocal?: boolean
  friendRoom?: FriendRoom
  publicRoomStatus?: 'publishing' | 'listed' | 'retrying'
  modmindAccount?: ModMindAccount
}
export interface JavaInfo {
  path: string
  version: string
  major: number
  arch?: '32' | '64'
}
export interface GameVersion {
  id: string
  type: string
  url: string
  releaseTime: string
}
export interface Catalog<T> {
  data: T
  cached: boolean
  stale: boolean
  error?: string
}
export interface ResourceHit {
  project_id: string
  title: string
  description: string
  body?: string
  icon_url?: string
  downloads: number
  author: string
  project_type: string
  slug: string
  localizedTitle?: string
  localizedDescription?: string
}
export interface ResourceVersion {
  id: string
  project_id: string
  name: string
  version_number: string
  changelog?: string
  game_versions: string[]
  loaders: string[]
  date_published?: string
  version_type?: 'release' | 'beta' | 'alpha'
  files: { url: string; filename: string; primary: boolean; size: number; hashes: Record<string, string> }[]
  dependencies: { project_id?: string; version_id?: string; file_name?: string; dependency_type: string }[]
}
export interface ResourceDependency {
  type: string
  project?: ResourceHit
  versionId?: string
  node?: string
  issue?: string
}
export interface ResourcePlanNode {
  project: ResourceHit
  version: ResourceVersion
  kind: ContentKind
  status: 'download' | 'installed' | 'update' | 'disabled'
  dependencies: ResourceDependency[]
}
export interface ResourcePlan {
  root: string
  nodes: ResourcePlanNode[]
  issues: string[]
  stale: boolean
  downloadCount: number
  totalSize: number
}
export interface NewResourcePlan extends ResourcePlan {
  runtime: { minecraft: string; loader: Loader }
  name: string
  environment?: { project: string; version: string }
}
export interface ContentFile {
  name: string
  enabled: boolean
  size: number
  title?: string
  originalTitle?: string
  version?: string
  description?: string
  authors?: string
  modIds?: string[]
  dependencies?: string[]
  minecraftRequirements?: string[]
  icon?: string
  metadataError?: string
  managed?: { projectId: string; versionId: string; hash: string }
}
export interface Backup {
  name: string
  size: number
  createdAt: number
}
export interface MokoBridge {
  invoke<T = unknown>(command: string, input?: Record<string, unknown>): Promise<T>
  subscribe(listener: (event: { type: string; data?: unknown }) => void): () => void
  window(action: 'minimize' | 'maximize' | 'close'): void
  droppedFilePath(file: File): string
}

export interface CreationArtifact {
  id: string
  name: string
  path: string
  kind: 'modpack' | ContentKind | 'other'
  size: number
  modifiedAt: number
}
export interface LocalCreation {
  id: string
  name: string
  path: string
  kind: string
  studio?: string
  minecraft?: string
  loader?: string
  status: 'ready' | 'draft'
  artifacts: CreationArtifact[]
  note?: string
}
export interface CreationCatalog {
  projects: LocalCreation[]
  roots: string[]
  warnings: string[]
  scannedAt: number
}
