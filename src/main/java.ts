import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import path from 'node:path'
import type { JavaInfo } from '../shared/types'
import { Store } from './storage'
import type { TaskContext } from './tasks'
import { getDispatcher } from './network'
import { runMinecraftTaskWithRecovery } from './vendor/modmind/minecraftTaskRecovery'
import { withToolInstallLock } from './vendor/modmind/managedToolInstall'
import {
  collectJavaCandidates,
  javaPathKey,
  normalizeJavaExecutable,
  type JavaDiscoveryOptions
} from './javaDiscovery'
const execute = promisify(execFile)
export function javaMajorFor(game: string): number {
  // Adapted from ModMind loaderCompatibility.ts, including the 26.x generation.
  if (game.startsWith('26.')) return 25
  const [major, minor = 0] = game.replace(/^1\./, '').split('.').map(Number)
  if (major <= 16) return 8
  if (major === 17) return 16
  return major < 20 || (major === 20 && minor <= 4) ? 17 : 21
}
export async function probeJava(executable: string): Promise<JavaInfo | undefined> {
  try {
    const candidate = await normalizeJavaExecutable(executable)
    if (!candidate) return undefined
    const result = await execute(candidate, ['-XshowSettings:properties', '-version'], {
      windowsHide: true,
      timeout: 6000,
      maxBuffer: 65536
    })
    const text = result.stderr + '\n' + result.stdout,
      version = /version\s+"([^"]+)"/.exec(text)?.[1] ?? /(?:openjdk|java)\s+([\d.]+)/i.exec(text)?.[1]
    if (!version) return undefined
    const major = Number(version.startsWith('1.') ? version.split('.')[1] : version.split(/[.+_-]/)[0])
    if (!Number.isInteger(major) || major < 1) return undefined
    const home = /^\s*java\.home\s*=\s*(.+?)\s*$/m.exec(text)?.[1]
    const actual = home ? await normalizeJavaExecutable(home) : undefined
    const dataModel = /^\s*sun\.arch\.data\.model\s*=\s*(32|64)\s*$/m.exec(text)?.[1]
    return { path: actual ?? candidate, version, major, arch: dataModel as JavaInfo['arch'] }
  } catch {
    return undefined
  }
}
export class JavaManager {
  found: JavaInfo[] = []
  private pending?: Promise<JavaInfo[]>
  private scanned = false
  constructor(
    private store: Store,
    private options: JavaDiscoveryOptions = {},
    private changed: () => void = () => {}
  ) {}
  get status() {
    return this.pending ? 'scanning' : this.scanned ? 'ready' : 'idle'
  }
  scan(refresh = true): Promise<JavaInfo[]> {
    if (this.pending) return this.pending
    if (!refresh && this.scanned) return Promise.resolve(this.found)
    this.pending = this.detect().finally(() => {
      this.pending = undefined
      this.changed()
    })
    this.changed()
    return this.pending
  }
  async pathsChanged(): Promise<JavaInfo[]> {
    await this.pending?.catch(() => {})
    return this.scan()
  }
  private async detect(): Promise<JavaInfo[]> {
    const candidates = await collectJavaCandidates(
      path.join(this.store.root, 'java'),
      this.store.state.settings.javaPaths,
      {
        ...this.options,
        minecraftRoots: [
          ...(this.store.state.localDirectories ?? []).map((item) => item.root),
          ...this.store.state.instances.flatMap((item) =>
            item.local && item.resourceRoot ? [item.resourceRoot] : []
          ),
          ...(this.options.minecraftRoots ?? [])
        ]
      }
    )
    const results: JavaInfo[] = []
    for (let offset = 0; offset < candidates.length; offset += 4) {
      const batch = candidates.slice(offset, offset + 4)
      for (const value of await Promise.all(batch.map(probeJava)))
        if (value && !results.some((x) => javaPathKey(x.path) === javaPathKey(value.path)))
          results.push(value)
    }
    this.scanned = true
    return (this.found = results.sort((a, b) => b.major - a.major))
  }
  async resolve(game: string, explicit?: string): Promise<JavaInfo> {
    const major = javaMajorFor(game)
    if (explicit) {
      const found = await probeJava(explicit)
      if (!found) throw new Error('指定的 Java 无法运行，请在实例设置中重新选择')
      if (found.major < major) throw new Error(`此版本至少需要 Java ${major}`)
      return found
    }
    if (!this.found.length) await this.scan()
    const found =
      this.found.find((x) => x.major === major) ?? this.found.find((x) => x.major > major && major >= 21)
    if (!found) throw new Error(`未找到 Java ${major}，请在设置里安装或指定 Java`)
    return found
  }
  async install(major: number, context: TaskContext): Promise<void> {
    const target = (
      {
        8: 'jre-legacy',
        16: 'java-runtime-alpha',
        17: 'java-runtime-gamma',
        21: 'java-runtime-delta',
        25: 'java-runtime-epsilon'
      } as Record<number, string>
    )[major]
    if (!target) throw new Error('请选择 Java 8、16、17、21 或 25')
    const destination = path.join(this.store.root, 'java', String(major))
    const { fetchJavaRuntimeManifest, installJavaRuntimeTask } = await import('@xmcl/installer')
    await withToolInstallLock(destination, context.signal, async () => {
      context.report(`正在获取 Java ${major} 安装清单`)
      const manifest = await fetchJavaRuntimeManifest({ target, dispatcher: getDispatcher() })
      await runMinecraftTaskWithRecovery({
        signal: context.signal,
        createTask: () => installJavaRuntimeTask({ destination, manifest, dispatcher: getDispatcher() }),
        onUpdate: (task) => context.report(`正在安装 Java ${major}`, task.progress, task.total)
      })
      const executable = path.join(destination, 'bin', process.platform === 'win32' ? 'java.exe' : 'java')
      const java = await probeJava(executable)
      if (!java || java.major !== major) throw new Error('Java 安装后验证失败，请重试')
      await this.store.update((s) => {
        if (!s.settings.javaPaths.includes(executable)) s.settings.javaPaths.push(executable)
      })
      await this.pathsChanged()
    })
  }
}
