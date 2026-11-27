import { jsonRequest } from './network'
import { curseforgeKey } from './curseforgeKey'
import type { DownloadSource } from './vendor/modmind/downloadService'

export async function curseforgeFile(
  project: number,
  file: number,
  officialFirst: boolean,
  signal: AbortSignal,
  key = curseforgeKey()
) {
  if (![project, file].every((value) => Number.isSafeInteger(value) && value > 0))
    throw new Error('CurseForge 文件编号无效')
  const sources: { url: string; headers: Record<string, string> }[] = [
    { url: `https://api.curseforge.com/v1/mods/${project}/files/${file}`, headers: { 'x-api-key': key } },
    { url: `https://mod.mcimirror.top/curseforge/v1/mods/${project}/files/${file}`, headers: {} }
  ]
  if (!officialFirst) sources.reverse()
  for (const [index, source] of sources.entries()) {
    try {
      const response = await jsonRequest<{ data: any }>(source.url, {
        headers: source.headers,
        signal: AbortSignal.any([signal, AbortSignal.timeout(8000)])
      })
      if (!response.data || Number(response.data.id) !== file || Number(response.data.modId) !== project)
        throw new Error('CurseForge 返回了不匹配的文件')
      return response.data
    } catch {
      signal.throwIfAborted()
      if (index === sources.length - 1) throw new Error('CurseForge 与镜像暂时不可用，请稍后重试')
    }
  }
}

export function curseforgeDownloadSources(
  url: string,
  officialFirst: boolean,
  key = curseforgeKey()
): DownloadSource[] {
  const target = new URL(url)
  if (target.protocol !== 'https:' || target.username || target.password)
    throw new Error('CurseForge 下载地址无效')
  const official: DownloadSource = { id: 'curseforge', label: 'CurseForge', url },
    supported = ['edge.forgecdn.net', 'mediafilez.forgecdn.net'].includes(target.hostname)
  if (!supported) return [official]
  official.headers = { 'x-api-key': key }
  const mirror: DownloadSource = {
    id: 'mcim',
    label: 'MCIM',
    url: 'https://mod.mcimirror.top' + target.pathname
  }
  return officialFirst ? [official, mirror] : [mirror, official]
}
