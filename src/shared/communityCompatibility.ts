import type { ModMindCompatibility } from './modmindCommunity'

export const communityLoaderNames = { forge: 'Forge', neoforge: 'NeoForge', fabric: 'Fabric', quilt: 'Quilt' }
type Loader = keyof typeof communityLoaderNames
const versionSource =
  '(?:1\\.\\d{1,2}(?:\\.(?:\\d{1,2}|x|\\*))?|(?:2[6-9]|3\\d)\\.\\d{1,2}(?:\\.(?:\\d{1,2}|x|\\*))?|\\d{2}w\\d{2}[a-z])'
const loaderSource = '(?:neo[ _-]*forge|forge|fabric|quilt)'
const gameContext = /minecraft|\bmc\b|我的世界|游戏版本|适用版本|支持版本|兼容版本|运行版本|适用于|适配版本/i
const loaderOf = (value: string) => value.toLowerCase().replace(/[ _-]/g, '') as Loader
const unique = <T>(values: T[]) => [...new Set(values)].slice(0, 24)
function plain(value?: string) {
  return (typeof value === 'string' ? value : '')
    .slice(0, 20000)
    .normalize('NFKC')
    .replace(/https?:\/\/[^\s<>\])]+/gi, ' ')
    .replace(/<[^>]{0,300}>/g, ' ')
    .replace(/`|_+|\*{2,}/g, ' ')
    .replace(/\r/g, '\n')
    .replace(/[。]/g, '\n')
}
function declarations(input: string, filename = false) {
  const games: string[] = [],
    loaders: Loader[] = []
  for (let line of input.split(/[\n;；]+/).slice(0, 500)) {
    // Keep statements about current support; exclude plans, old support and explicit exclusions.
    line = line.replace(
      /(?:暂不支持|尚不支持|不支持|不兼容|不适配|计划(?:支持|适配|移植)|未来(?:支持|适配)|曾(?:经)?支持|旧版(?:本)?(?:支持|适用)?)[^,，;；\n]*/gi,
      ' '
    )
    const foundLoaders = [
      ...line.matchAll(new RegExp('(?<![a-z])(' + loaderSource + ')(?![a-z])', 'gi'))
    ].slice(0, 32)
    let accepted = false
    const versions = [
      ...line.matchAll(
        new RegExp(
          '(?<![0-9.])([<>]=?\\s*)?(' + versionSource + ')(?=$|\\.(?!\\d)|[^a-z0-9.]|' + loaderSource + ')',
          'gi'
        )
      )
    ].slice(0, 64)
    for (let i = 0; i < versions.length; i++) {
      const match = versions[i],
        start = match.index!,
        raw = match[2].toLowerCase()
      if (/^1\./.test(raw) && Number(raw.split('.')[1]) > 30) continue
      const before = line.slice(Math.max(0, start - 45), start)
      const after = line.slice(start + match[0].length, start + match[0].length + 40)
      const nearbyLoader = foundLoaders.some((loader) => Math.abs(loader.index! - start) < 55)
      const heading = /^\s*(?:[[(（【]\s*)?$/.test(line.slice(0, start))
      const context = gameContext.test(before) || gameContext.test(line.slice(0, 45))
      const loaderNumber =
        /(?:neo[ _-]*forge|forge|fabric(?:\s+loader)?|quilt(?:\s+loader)?)\s*(?:版本|version)?\s*[:：=]?\s*$/i.test(
          before
        ) && !/^1\.(?:[7-9]|[12]\d)(?:\.|$)/.test(raw)
      // Unlabelled release numbers in prose and mod version fields are deliberately ignored.
      if (loaderNumber || !(context || nearbyLoader || (!filename && heading))) continue
      if (filename) {
        const directlyAfter = foundLoaders.some(
          (loader) =>
            loader.index! < start && /^[-\s()[\]]*$/.test(line.slice(loader.index! + loader[0].length, start))
        )
        const directlyBefore = foundLoaders.some(
          (loader) =>
            loader.index! > start &&
            /^[-\s()[\]]*$/.test(line.slice(start + match[0].length, loader.index!)) &&
            !versions.some((other) => other.index! > loader.index! && other.index! - loader.index! < 35)
        )
        const modern = !raw.startsWith('1.') || Number(raw.split('.')[1]) >= 7
        if (!/(?:minecraft|\bmc)[-\s]*$/i.test(before) && !(modern && (directlyAfter || directlyBefore)))
          continue
      }
      let label = (match[1]?.replace(/\s/g, '') ?? '') + raw
      const next = versions[i + 1]
      if (
        next &&
        !match[1] &&
        !next[1] &&
        /^\s*(?:-|~|～|–|—|至|到)\s*$/.test(line.slice(start + match[0].length, next.index))
      ) {
        label = raw + '–' + next[2].toLowerCase()
        i++
      } else if (!match[1] && /^\s*(?:\+|及以上|及以后|或更高|以上)/.test(after)) label = '>=' + raw
      else if (!match[1] && /^\s*(?:及以下|及以前|或更低|以下)/.test(after)) label = '<=' + raw
      games.push(label.replace(/\*/g, 'x'))
      accepted = true
    }
    // A standalone "Fabric 模组" is useful even when the author omitted a game version.
    if (accepted || !versions.length)
      for (const loader of foundLoaders) {
        const tail = line.slice(loader.index! + loader[0].length, loader.index! + loader[0].length + 16)
        if (/^\s*(?:API|Config|配置库|前置|依赖)(?:\b|[\s，,。]|$)/i.test(tail)) continue
        loaders.push(loaderOf(loader[0]))
      }
  }
  return { minecraft: unique(games), loaders: unique(loaders) }
}

/** Author declarations are suggestions. They never change download permissions or replace JAR metadata. */
export function inferCommunityCompatibility(input: {
  name?: string
  summary?: string
  description?: string
  fileName?: string
}): ModMindCompatibility | undefined {
  const prose = declarations([input.name, input.summary, input.description].map(plain).join('\n'))
  const file = declarations(plain(input.fileName), true)
  const minecraft = prose.minecraft.length ? prose.minecraft : file.minecraft
  const loaders = prose.loaders.length ? prose.loaders : file.loaders
  return minecraft.length || loaders.length ? { minecraft, loaders } : undefined
}

function tuple(value: string) {
  return /^\d+\.\d+(?:\.\d+)?$/.test(value)
    ? value.split('.').map(Number).concat([0, 0]).slice(0, 3)
    : undefined
}
function compare(a: number[], b: number[]) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return Math.sign(a[i] - b[i])
  return 0
}
export function matchesCommunityMinecraft(game: string, hints: string[]) {
  if (!hints.length) return true
  return hints.some((hint) => {
    if (hint === game) return true
    const value = tuple(game)
    if (!value) return false
    if (/\.x$/.test(hint))
      return hint
        .slice(0, -2)
        .split('.')
        .every((part, i) => Number(part) === value[i])
    const range = hint.split('–')
    if (range.length === 2) {
      const low = tuple(range[0]),
        high = tuple(range[1])
      return !!low && !!high && compare(value, low) >= 0 && compare(value, high) <= 0
    }
    const constraint = /^(>=|<=|>|<)(.+)$/.exec(hint)
    const other = tuple(constraint?.[2] ?? hint)
    if (!other) return false
    const order = compare(value, other)
    if (!constraint) return order === 0
    return constraint[1] === '>='
      ? order >= 0
      : constraint[1] === '<='
        ? order <= 0
        : constraint[1] === '>'
          ? order > 0
          : order < 0
  })
}

export function matchesCommunityHints(
  instance: { minecraft: string; loader: string },
  hints?: ModMindCompatibility
) {
  return (
    !hints ||
    (matchesCommunityMinecraft(instance.minecraft, hints.minecraft) &&
      (!hints.loaders.length || hints.loaders.includes(instance.loader as Loader)))
  )
}
