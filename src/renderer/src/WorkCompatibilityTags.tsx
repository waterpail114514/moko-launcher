import type { ModMindCompatibility } from '../../shared/modmindCommunity'
import { communityLoaderNames } from '../../shared/communityCompatibility'

export function WorkCompatibilityTags({ value }: { value?: ModMindCompatibility }) {
  if (!value || (!value.minecraft.length && !value.loaders.length)) return null
  const games = value.minecraft.slice(0, 3).join(' / ') + (value.minecraft.length > 3 ? ' …' : '')
  const title =
    '作者标注：' +
    [
      value.minecraft.length ? 'Minecraft ' + value.minecraft.join(' / ') : '',
      ...value.loaders.map((loader) => communityLoaderNames[loader])
    ]
      .filter(Boolean)
      .join(' · ')
  return (
    <span className="mm-work-compatibility" aria-label="适用版本" title={title}>
      {games && <span>MC {games}</span>}
      {value.loaders.map((loader) => (
        <span key={loader}>{communityLoaderNames[loader]}</span>
      ))}
    </span>
  )
}
