import path from 'node:path'
import os from 'node:os'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { Store } from './storage'
import { inspectLocalGame, inspectLocalVersion, localVersionKey } from './localGame'
import type { LocalGameDirectory } from '../shared/types'

export function pclFolderPaths(value: string): string[] {
  return value
    .split('|')
    .slice(0, 64)
    .flatMap((entry) => {
      const index = entry.indexOf('>'),
        directory = index < 0 ? '' : entry.slice(index + 1).trim()
      return directory && directory.length < 4096 && path.isAbsolute(directory) ? [directory] : []
    })
}
async function recordedFolders(): Promise<string[]> {
  if (process.platform !== 'win32') return []
  // Query only the directory list. Other PCL registry values include account data.
  const script =
    "[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false); $v=Get-ItemPropertyValue -LiteralPath 'HKCU:\\Software\\PCL' -Name 'LaunchFolders' -ErrorAction SilentlyContinue; if($v){ConvertTo-Json -InputObject $v -Compress}"
  try {
    const executable = path.join(
        process.env.SystemRoot ?? 'C:\\Windows',
        'System32/WindowsPowerShell/v1.0/powershell.exe'
      ),
      { stdout } = await promisify(execFile)(
        executable,
        [
          '-NoLogo',
          '-NoProfile',
          '-NonInteractive',
          '-EncodedCommand',
          Buffer.from(script, 'utf16le').toString('base64')
        ],
        { windowsHide: true, timeout: 5000, maxBuffer: 128 * 1024, encoding: 'utf8' }
      )
    const value = JSON.parse(stdout.trim() || '""')
    return typeof value === 'string' ? pclFolderPaths(value) : []
  } catch {
    return []
  }
}
export interface DiscoveryLocations {
  onlyDirectories?: string[]
  appData?: string
  launcherDirectory?: string
  recordedFolders?: () => Promise<string[]>
}
export class LocalDiscovery {
  scanning = false
  private cached?: { time: number; directories: LocalGameDirectory[] }
  private pending?: Promise<LocalGameDirectory[]>
  constructor(
    private store: Store,
    private locations: DiscoveryLocations = {},
    private changed: () => void = () => {},
    private connect?: (directory: Awaited<ReturnType<typeof inspectLocalGame>>) => Promise<void>
  ) {}
  async list(refresh = false) {
    if (this.pending) return this.pending
    if (!refresh && this.cached && Date.now() - this.cached.time < 30000) return this.cached.directories
    this.scanning = true
    this.changed()
    this.pending = this.scan()
      .then((directories) => {
        this.cached = { time: Date.now(), directories }
        return directories
      })
      .finally(() => {
        this.pending = undefined
        this.scanning = false
        this.changed()
      })
    return this.pending
  }
  async remember(directory: { root: string; versions: unknown[] }) {
    if (!directory.versions.length) return
    this.cached = undefined
    await this.store.update((state) => {
      state.localDirectories ??= []
      const record = {
          root: directory.root,
          versionCount: directory.versions.length,
          available: true,
          checkedAt: Date.now()
        },
        existing = state.localDirectories.find(
          (item) => item.root.toLowerCase() === directory.root.toLowerCase()
        )
      if (existing) Object.assign(existing, record)
      else state.localDirectories.push(record)
    })
  }
  private async scan() {
    const keyOf = (root: string) =>
        process.platform === 'win32' ? path.resolve(root).toLowerCase() : path.resolve(root),
      known = new Set([
        ...(this.store.state.localDirectories ?? []).map((directory) => keyOf(directory.root)),
        ...this.store.state.instances
          .filter(
            (item) =>
              item.resourceRoot && keyOf(item.resourceRoot) !== keyOf(path.join(this.store.root, 'runtime'))
          )
          .map((item) => keyOf(item.resourceRoot!))
      ])
    const candidates = [
        ...(this.store.state.localDirectories ?? []).map((directory) => directory.root),
        ...(this.locations.onlyDirectories ??
          (await (this.locations.recordedFolders ?? recordedFolders)().catch(() => []))),
        ...this.store.state.instances
          .map((instance) => instance.resourceRoot)
          .filter((root): root is string => Boolean(root)),
        ...(this.locations.onlyDirectories
          ? []
          : [
              path.join(this.locations.appData ?? process.env.APPDATA ?? os.homedir(), '.minecraft'),
              this.locations.launcherDirectory ?? path.dirname(process.execPath)
            ])
      ],
      results: LocalGameDirectory[] = [],
      seen = new Set<string>(),
      managedRuntime = keyOf(path.join(this.store.root, 'runtime')),
      contentRoots = new Map<string, string>()
    for (const directory of [...new Set(candidates)].slice(0, 80)) {
      const candidate = keyOf(directory)
      if (seen.has(candidate) || candidate === managedRuntime) continue
      try {
        const inspected = await inspectLocalGame(directory),
          key = keyOf(inspected.root)
        if (!inspected.versions.length) throw new Error('No usable versions')
        if (seen.has(key) || key === managedRuntime) continue
        seen.add(key)
        for (const version of inspected.versions)
          contentRoots.set(localVersionKey(inspected.root, version.id), version.contentRoot)
        results.push({
          root: inspected.root,
          versionCount: inspected.versions.length,
          available: true,
          checkedAt: Date.now()
        })
        await this.connect?.(inspected)
      } catch {
        const key = keyOf(directory)
        if (known.has(key) && !seen.has(key)) {
          seen.add(key)
          results.push({ root: directory, versionCount: 0, available: false, checkedAt: Date.now() })
        }
      }
    }
    const checks = new Map<string, { unavailable?: string; gamePath?: string }>()
    for (const item of this.store.state.instances) {
      if (!item.resourceRoot || keyOf(item.resourceRoot) === managedRuntime) continue
      try {
        const gamePath =
          contentRoots.get(localVersionKey(item.resourceRoot, item.versionId!)) ??
          (await inspectLocalVersion(item.resourceRoot, item.versionId!)).contentRoot
        checks.set(item.id, { gamePath })
      } catch {
        checks.set(item.id, { unavailable: '路径不可用，请连接原磁盘或重新选择目录' })
      }
    }
    await this.store.update((state) => {
      state.localDirectories = [
        ...results,
        ...(state.localDirectories ?? []).filter((directory) => !seen.has(keyOf(directory.root)))
      ]
      for (const item of state.instances) {
        const check = checks.get(item.id)
        if (!check) continue
        item.unavailable = check.unavailable
        if (item.local && check.gamePath) item.local.gamePath = check.gamePath
      }
    })
    return results
  }
}
