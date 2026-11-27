import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { release } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import type { GameGpu } from '../shared/types'
import type { Store } from './storage'
import script from './gameGpu.ps1?raw'

const execute = promisify(execFile)
const specificAdapter = process.platform === 'win32' && Number(release().split('.')[2]) >= 22000
const legacyGpus = [
  { id: 'high-performance', name: '高性能 GPU' },
  { id: 'power-saving', name: '节能 GPU' }
]

async function windowsGpu(action: string, root = '', java = '', gpu = '') {
  const { stdout } = await execute(
    path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
    {
      windowsHide: true,
      timeout: 10000,
      env: {
        ...process.env,
        MOKO_GPU_ACTION: action,
        MOKO_GPU_PROFILE: createHash('sha256').update(root).digest('hex'),
        MOKO_GPU_JAVA: java,
        MOKO_GPU_ID: gpu
      }
    }
  ).catch(() => {
    throw new Error(action === 'list' ? '读取 Windows 显卡列表失败' : '更新 Java 的 Windows 图形首选项失败')
  })
  return stdout.trim()
}

export async function listGameGpus(): Promise<GameGpu[]> {
  if (process.platform !== 'win32') return []
  return specificAdapter ? JSON.parse(await windowsGpu('list')) : legacyGpus
}

// Serialize registry changes with preference changes and the actual Java spawn.
let pending = Promise.resolve()
export function withGameGpu<T>(work: () => Promise<T>): Promise<T> {
  const next = pending.then(work)
  pending = next.then(
    () => {},
    () => {}
  )
  return next
}

export async function validateGameGpu(value: unknown) {
  if (value === 'system') return
  if (typeof value !== 'string' || !(await listGameGpus()).some((gpu) => gpu.id === value))
    throw new Error('这张显卡当前不可用，请重新选择')
}

export async function resetGameGpu(root: string) {
  if (process.platform === 'win32') await windowsGpu('reset', root)
}

export function launchWithGameGpu<T>(store: Store, java: string, launch: () => Promise<T>): Promise<T> {
  const selected = store.state.settings.gameGpu
  if (process.platform !== 'win32' || !selected || selected === 'system') return launch()
  return withGameGpu(async () => {
    const gpu = store.state.settings.gameGpu
    if (gpu && gpu !== 'system' && (await windowsGpu('apply', store.root, java, gpu)) === 'missing')
      throw new Error('所选显卡当前不可用，请在设置中重新选择游戏显卡')
    return launch()
  })
}
