import type { Instance, ServerCard } from './types'

export function matchesServerRuntime(
  instance: Pick<Instance, 'minecraft' | 'loader' | 'loaderVersion'>,
  card: Pick<ServerCard, 'minecraft' | 'compatibleVersions' | 'loader' | 'loaderVersion'>
): boolean {
  const versions = [card.minecraft, ...(card.compatibleVersions ?? [])].filter(Boolean)
  return (
    (!versions.length || versions.includes(instance.minecraft)) &&
    (!card.loader || instance.loader === card.loader) &&
    (!card.loaderVersion || instance.loaderVersion === card.loaderVersion)
  )
}
