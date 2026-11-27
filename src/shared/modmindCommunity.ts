export interface ModMindCompatibility {
  minecraft: string[]
  loaders: ('forge' | 'neoforge' | 'fabric' | 'quilt')[]
}
export interface ModMindWorkVersion {
  id: string
  version: string
  fileName: string
  sizeBytes: string
  sha256?: string
  releaseNotes?: string
  createdAt?: string
}
export interface ModMindWork {
  id: string
  name: string
  category: 'MOD' | 'MODPACK' | 'PLUGIN'
  summary: string
  authorName?: string
  authorAvatarUrl?: string
  imageUrl?: string
  downloadCount?: number
  createdAt?: string
  updatedAt?: string
  reviewStatus: string
  marketStatus: string
  frozenUntil?: string
  canDownload: boolean
  latestVersion?: ModMindWorkVersion
  compatibility?: ModMindCompatibility
}
export interface ModMindWorkDetail extends ModMindWork {
  description: string
  versions: ModMindWorkVersion[]
}
export interface ModMindWorksPage {
  items: ModMindWork[]
  nextCursor?: string
}
export interface ModMindCommunityState {
  termsAccepted: boolean
  termsVersion: string
  canUpload: boolean
}
export interface ModMindTerms {
  version: string
  accepted: boolean
  sections: { title: string; text: string }[]
}
export interface ModMindWorkArtifact {
  artifact: string
  name: string
  kind: 'mod' | 'modpack'
  size: number
  sha256: string
  minecraft?: string
  minecraftRequirements?: string[]
  loader?: string
}
export interface ModMindPreparedWork {
  work: ModMindWork
  version: ModMindWorkVersion
  artifacts: ModMindWorkArtifact[]
}
