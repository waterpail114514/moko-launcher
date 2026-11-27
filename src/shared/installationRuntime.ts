import { satisfies } from 'semver'
import type { GameVersion, Loader, ResourceVersion } from './types'
import type { ModMindCompatibility, ModMindWorkArtifact } from './modmindCommunity'
import { matchesCommunityMinecraft } from './communityCompatibility'

export const NEW_INSTANCE = '__new__'
export interface InstallationRuntime {
  minecraft: string
  loader: Loader
}
const loaders: Loader[] = ['fabric', 'neoforge', 'forge', 'quilt']
const stable = (id: string) => /^\d+\.\d+(?:\.\d+)?$/.test(id)
export const newestGames = (games: string[]) =>
  [...new Set(games)].sort(
    (a, b) => Number(stable(b)) - Number(stable(a)) || b.localeCompare(a, undefined, { numeric: true })
  )

export function resourceRuntime(
  version: ResourceVersion,
  type: string,
  game = '',
  loader = ''
): InstallationRuntime {
  const minecraft = game || newestGames(version.game_versions)[0]
  if (!minecraft || !version.game_versions.includes(minecraft))
    throw new Error('所选资源不支持这个 Minecraft 版本')
  if (type === 'shader') {
    if (!version.loaders.includes('iris'))
      throw new Error('此光影需要 OptiFine，请选择已有 OptiFine 游戏；新建光影游戏使用 Iris')
    return { minecraft, loader: 'fabric' }
  }
  if (type === 'resourcepack') return { minecraft, loader: 'vanilla' }
  const selected = loader || loaders.find((id) => version.loaders.includes(id))
  if (!selected || !loaders.includes(selected as Loader) || !version.loaders.includes(selected))
    throw new Error('所选资源没有匹配的游戏加载器')
  return { minecraft, loader: selected as Loader }
}

/** Fabric/Quilt alternatives and Maven ranges from the actual JAR take priority over prose. */
export function matchesModMinecraft(game: string, requirements?: string[]): boolean {
  if (!requirements?.length) return true
  return requirements.some((requirement) => {
    if (requirement === game || requirement === '*') return true
    const maven = /^([[(])([^,]*),([^\])]*)([\])])$/.exec(requirement)
    let range = requirement
    if (maven)
      range = [
        maven[2] && `${maven[1] === '[' ? '>=' : '>'}${maven[2]}`,
        maven[3] && `${maven[4] === ']' ? '<=' : '<'}${maven[3]}`
      ]
        .filter(Boolean)
        .join(' ')
    else if (/^\[[^,]+\]$/.test(range)) range = range.slice(1, -1)
    if (!stable(game)) return false
    const normalized = game.split('.').length === 2 ? game + '.0' : game
    return satisfies(normalized, range, { loose: true, includePrerelease: false })
  })
}

export function communityGames(
  artifact: ModMindWorkArtifact,
  hints: ModMindCompatibility | undefined,
  versions: GameVersion[]
): string[] {
  const known = [
    ...versions
      .filter(
        (v) => v.type === 'release' || artifact.minecraftRequirements?.length || hints?.minecraft.length
      )
      .map((v) => v.id),
    ...(hints?.minecraft.filter((id) => stable(id) || /^\d{2}w\d{2}[a-z]$/.test(id)) ?? [])
  ]
  return newestGames(known).filter((game) =>
    artifact.minecraftRequirements?.length
      ? matchesModMinecraft(game, artifact.minecraftRequirements)
      : matchesCommunityMinecraft(game, hints?.minecraft ?? [])
  )
}

export function communityRuntime(
  artifact: ModMindWorkArtifact,
  hints: ModMindCompatibility | undefined,
  versions: GameVersion[],
  game = '',
  loader = ''
): InstallationRuntime {
  const knownGame = artifact.minecraftRequirements?.length || hints?.minecraft.length
  const minecraft = game || (knownGame ? communityGames(artifact, hints, versions)[0] : '')
  if (!minecraft) throw new Error('作品未提供可用的游戏版本，请选择 Minecraft 版本')
  if (!matchesModMinecraft(minecraft, artifact.minecraftRequirements))
    throw new Error('Minecraft 版本与模组文件的要求不匹配')
  const selected = loader || artifact.loader || hints?.loaders[0]
  if (!selected || !loaders.includes(selected as Loader)) throw new Error('请选择作品需要的加载器')
  if (artifact.loader && artifact.loader !== selected) throw new Error('加载器与模组文件的要求不匹配')
  return { minecraft, loader: selected as Loader }
}
