import { promises as fs } from 'node:fs'
import path from 'node:path'
import { noLinks } from './storage'
import { readFriendLogs } from './friendNetwork'

export async function enableFriendRelay(temp: string): Promise<boolean> {
  if (process.platform !== 'win32') return false
  const file = `moko-room-engine-win-${process.arch}.exe`
  const resources = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  const candidates = [
    ...(resources ? [path.join(resources, 'multiplayer', file)] : []),
    path.resolve(__dirname, '../../assets/runtime', file)
  ]
  const adapter = await (async () => {
    for (const candidate of candidates) {
      if (await fs.access(candidate).then(() => true, () => false)) return candidate
    }
  })()
  if (!adapter) return false
  const { directory } = await readFriendLogs(temp)
  if (!directory) throw new Error('未找到联机运行目录，请重新连接')
  const engine = path.join(directory, 'embedded-easytier', 'easytier-core.exe')
  const original = path.join(path.dirname(engine), 'easytier-core.original.exe')
  await noLinks(temp, engine)
  await noLinks(temp, original)
  // Only adapt this session's extracted copy. The downloaded upstream package is unchanged.
  await fs.rename(engine, original)
  await fs.copyFile(adapter, engine)
  return true
}
