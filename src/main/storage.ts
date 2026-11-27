import { promises as fs, constants } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { AppState, Instance } from '../shared/types'

import { validateRelativePath } from '../shared/filePath'

export function within(root: string, relative: string): string {
  validateRelativePath(relative)
  const resolved = path.resolve(root, relative)
  if (!resolved.startsWith(path.resolve(root) + path.sep)) throw new Error('文件路径超出实例目录')
  return resolved
}
export async function noLinks(root: string, target: string): Promise<void> {
  const relative = path.relative(root, target)
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('操作超出管理目录')
  let current = root
  for (const piece of ['', ...relative.split(path.sep)]) {
    current = path.join(current, piece)
    const stat = await fs.lstat(current).catch((e) => {
      if (e.code !== 'ENOENT') throw e
      return null
    })
    if (stat?.isSymbolicLink()) throw new Error('此操作需要普通目录，请先移除目录链接')
  }
}
export async function atomicJson(file: string, data: unknown): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true })
  const temp = `${file}.${randomUUID()}.tmp`
  try {
    await fs.writeFile(temp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 })
    await fs.rename(temp, file)
  } finally {
    await fs.rm(temp, { force: true }).catch(() => {})
  }
}
// File removals into Moko's recovery directory can cross disk boundaries.
export async function moveFile(source: string, destination: string): Promise<void> {
  try {
    await fs.rename(source, destination)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error
    await fs.copyFile(source, destination, constants.COPYFILE_EXCL)
    try {
      await fs.unlink(source)
    } catch (error) {
      await fs.unlink(destination).catch(() => {})
      throw error
    }
  }
}
export class Store {
  state!: AppState
  private queue: Promise<unknown> = Promise.resolve()
  constructor(
    readonly root: string,
    readonly changed: () => void = () => {}
  ) {}
  async init(): Promise<void> {
    await fs.mkdir(this.root, { recursive: true })
    const file = path.join(this.root, 'state.json')
    try {
      this.state = JSON.parse(await fs.readFile(file, 'utf8'))
      if (
        this.state.schema !== 1 ||
        !Array.isArray(this.state.instances) ||
        !Array.isArray(this.state.accounts) ||
        !Array.isArray(this.state.jobs) ||
        !this.state.settings
      )
        throw new Error('启动器数据格式无效')
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT')
        throw new Error('无法读取启动器数据；原文件已保留，请从诊断目录检查 state.json', { cause: e })
      this.state = {
        schema: 1,
        instances: [],
        accounts: [],
        jobs: [],
        settings: {
          theme: 'system',
          memory: 4096,
          memoryMode: 'auto',
          downloadSource: 'auto',
          javaPaths: [],
          closeOnLaunch: false,
          enableMcp: false,
          mcpPort: 28640
        }
      }
    }
    Reflect.deleteProperty(this.state.settings, 'microsoftClientId')
    Reflect.deleteProperty(this.state.settings, 'curseforgeKey')
    this.state.settings.memoryMode ??= this.state.settings.memory === 4096 ? 'auto' : 'manual'
    for (const job of this.state.jobs)
      if (['running', 'queued'].includes(job.status)) {
        job.status = 'failed'
        job.error = '上次运行被中断，可重试继续'
        job.finishedAt = Date.now()
      }
    for (const instance of this.state.instances) {
      instance.memoryMode ??= instance.memory === this.state.settings.memory ? 'inherit' : 'manual'
      if (
        !instance.origin &&
        instance.resourceRoot &&
        path.resolve(instance.resourceRoot) !== path.resolve(this.root, 'runtime')
      )
        instance.origin = 'local'
      if (!instance.pack) {
        const job = [...this.state.jobs]
          .reverse()
          .find((j) => j.instanceId === instance.id && ['importPack', 'remotePack'].includes(j.kind))
        if (job)
          instance.pack = {
            kind: job.kind as 'importPack' | 'remotePack',
            input: job.kind === 'importPack' ? { path: job.input.path } : { version: job.input.version },
            complete: job.status === 'success'
          }
      }
      if (instance.pack && !instance.pack.complete) instance.status = 'error'
    }
    await this.update(() => {})
  }
  update(change: (state: AppState) => void): Promise<void> {
    const work = this.queue.then(async () => {
      const draft = structuredClone(this.state)
      change(draft)
      draft.jobs = draft.jobs.slice(-100)
      await atomicJson(path.join(this.root, 'state.json'), draft)
      this.state = draft
      this.changed()
    })
    this.queue = work.catch(() => {})
    return work
  }
  instance(id: string): Instance {
    const item = this.state.instances.find((x) => x.id === id)
    if (!item || !/^[a-f0-9-]{36}$/.test(item.id)) throw new Error('实例不存在')
    return item
  }
  game(id: string): string {
    const item = this.instance(id)
    if (item.local) {
      const root = item.resourceRoot
      if (!root || !path.isAbsolute(root) || !path.isAbsolute(item.local.gamePath) || !item.versionId)
        throw new Error('本地游戏目录记录无效，请重新接入')
      const game = path.resolve(item.local.gamePath),
        allowed = [path.resolve(root), within(root, `versions/${item.versionId}`)]
      if (!allowed.includes(game)) throw new Error('本地游戏目录超出版本范围')
      return game
    }
    return within(this.root, `instances/${id}/game`)
  }
  async ensureGame(id: string): Promise<string> {
    const item = this.instance(id),
      dir = this.game(id)
    if (item.local) {
      try {
        if (!(await fs.stat(item.resourceRoot!)).isDirectory() || !(await fs.stat(dir)).isDirectory())
          throw new Error('Missing directory')
        await noLinks(item.resourceRoot!, dir)
      } catch {
        throw new Error('游戏路径不可用，请连接原磁盘或重新选择目录')
      }
    } else await noLinks(this.root, dir)
    return dir
  }
  async gameFile(id: string, relative: string): Promise<string> {
    const dir = await this.ensureGame(id)
    const file = within(dir, relative)
    await noLinks(dir, file)
    return file
  }
}
export async function copyTree(source: string, destination: string, signal?: AbortSignal): Promise<void> {
  const sourceStat = await fs.lstat(source)
  if (sourceStat.isSymbolicLink()) throw new Error(`导入内容含目录链接：${path.basename(source)}`)
  signal?.throwIfAborted()
  if (sourceStat.isDirectory()) {
    await fs.mkdir(destination, { recursive: true })
    for (const name of await fs.readdir(source))
      await copyTree(path.join(source, name), within(destination, name), signal)
  } else if (sourceStat.isFile()) {
    await fs.mkdir(path.dirname(destination), { recursive: true })
    await fs.copyFile(source, destination)
  }
}
