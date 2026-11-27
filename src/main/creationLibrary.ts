import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createHash } from 'node:crypto'
import type { CreationArtifact, CreationCatalog, LocalCreation } from '../shared/types'
import { noLinks } from './storage'
import { walkZip } from './archive'
import { Instances } from './instances'

export interface CreationLocations {
  appData: string
  documents: string
}
const identity = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 24)
const key = (value: string) => (process.platform === 'win32' ? value.toLowerCase() : value)
async function readJson(file: string): Promise<any> {
  const info = await fs.stat(file)
  if (!info.isFile() || info.size > 2 * 1024 ** 2) throw new Error('项目索引或清单过大')
  return JSON.parse(await fs.readFile(file, 'utf8'))
}

export class CreationLibrary {
  private cached?: CreationCatalog
  private pending?: Promise<CreationCatalog>
  constructor(
    private instances: Instances,
    private locations: CreationLocations = {
      appData:
        process.env.APPDATA ??
        path.join(os.homedir(), process.platform === 'darwin' ? 'Library/Application Support' : '.config'),
      documents: path.join(os.homedir(), 'Documents')
    }
  ) {}

  async list(refresh = false): Promise<CreationCatalog> {
    if (this.pending) return this.pending
    if (!refresh && this.cached && Date.now() - this.cached.scannedAt < 30000) return this.cached
    this.pending = this.scan()
      .then((result) => (this.cached = result))
      .finally(() => {
        this.pending = undefined
      })
    return this.pending
  }

  private async scan(): Promise<CreationCatalog> {
    const warnings: string[] = [],
      candidates = new Map<string, string>(),
      roots = new Map<string, string>()
    const addRoot = (value: unknown) => {
      if (typeof value === 'string' && path.isAbsolute(value))
        roots.set(key(path.resolve(value)), path.resolve(value))
    }
    addRoot(path.join(this.locations.documents, 'ModMind Projects'))
    const profiles = new Set([path.join(this.locations.appData, 'modmind')])
    for (const item of await fs.readdir(this.locations.appData, { withFileTypes: true }).catch(() => []))
      if (item.isDirectory() && /^modmind(?:[- .].*)?$/i.test(item.name))
        profiles.add(path.join(this.locations.appData, item.name))
    for (const profile of profiles) {
      for (const name of ['recent-projects.json', 'project-directory.json']) {
        try {
          const value = await readJson(path.join(profile, name))
          if (name === 'project-directory.json') addRoot(value)
          else if (Array.isArray(value))
            for (const item of value.slice(0, 200)) {
              const directory = typeof item === 'string' ? item : item?.path
              if (typeof directory !== 'string' || !path.isAbsolute(directory)) continue
              const resolved = path.resolve(directory)
              candidates.set(key(resolved), resolved)
              addRoot(path.dirname(resolved))
            }
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
            warnings.push(`${path.basename(profile)} 的 ${name} 读取失败`)
        }
      }
    }
    const ignored = new Set([
      'node_modules',
      '.git',
      '.gradle',
      '.modmind',
      'build',
      'out',
      'dist',
      'release',
      'run',
      'runtime',
      'saves'
    ])
    const queue = [...roots.values()].map((directory) => ({ directory, depth: 0 })),
      seen = new Set<string>()
    let cursor = 0
    while (cursor < queue.length && cursor < 1200 && candidates.size < 250) {
      const { directory, depth } = queue[cursor++]
      if (seen.has(key(directory))) continue
      seen.add(key(directory))
      const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => [])
      if (entries.some((item) => item.name === 'modmind.project.json' && item.isFile())) {
        candidates.set(key(directory), directory)
        continue
      }
      if (depth >= 3) continue
      for (const item of entries)
        if (
          item.isDirectory() &&
          !item.isSymbolicLink() &&
          !item.name.startsWith('.') &&
          !ignored.has(item.name.toLowerCase()) &&
          queue.length < 1600
        )
          queue.push({ directory: path.join(directory, item.name), depth: depth + 1 })
    }
    if (cursor >= 1200 || candidates.size >= 250)
      warnings.push('本轮扫描已到数量上限，已优先识别最近项目；其余作品可先在 ModMind 中打开后刷新。')
    const projects: LocalCreation[] = [],
      realSeen = new Set<string>()
    for (const directory of candidates.values()) {
      try {
        const real = await fs.realpath(directory)
        if (realSeen.has(key(real))) continue
        realSeen.add(key(real))
        const info = await readJson(path.join(real, 'modmind.project.json'))
        if (!info || typeof info.name !== 'string' || !info.name.trim()) throw new Error('项目名称缺失')
        const project: LocalCreation = {
          id: identity(key(real)),
          name: info.name.slice(0, 180),
          path: real,
          kind: typeof info.kind === 'string' ? info.kind : 'mod',
          studio: typeof info.studioName === 'string' ? info.studioName.slice(0, 100) : undefined,
          minecraft:
            typeof info.minecraftVersion === 'string' ? info.minecraftVersion.slice(0, 80) : undefined,
          loader: typeof info.loader === 'string' ? info.loader.slice(0, 60) : undefined,
          status: 'draft',
          artifacts: []
        }
        await this.inspectArtifacts(project)
        project.status = project.artifacts.length ? 'ready' : 'draft'
        projects.push(project)
      } catch (error) {
        warnings.push(
          `${path.basename(directory)}：${(error as NodeJS.ErrnoException).code === 'ENOENT' ? '项目目录已移动或暂不可用' : '项目清单读取失败'}`
        )
      }
    }
    projects.sort(
      (a, b) =>
        Number(b.status === 'ready') - Number(a.status === 'ready') || a.name.localeCompare(b.name, 'zh-CN')
    )
    return { projects, roots: [...roots.values()], warnings: warnings.slice(0, 20), scannedAt: Date.now() }
  }

  private async inspectArtifacts(project: LocalCreation): Promise<void> {
    const candidates: { file: string; size: number; modifiedAt: number }[] = []
    for (const relative of ['.modmind/exports', 'build/libs', 'exports', 'dist', 'release', '']) {
      const directory = path.join(project.path, relative)
      try {
        await noLinks(project.path, directory)
      } catch {
        continue
      }
      for (const entry of (await fs.readdir(directory, { withFileTypes: true }).catch(() => [])).slice(
        0,
        300
      )) {
        if (
          !entry.isFile() ||
          !/\.(mrpack|zip|jar|mcpack|mcaddon)$/i.test(entry.name) ||
          /(?:-sources|-javadoc|-dev)\./i.test(entry.name)
        )
          continue
        const file = path.join(directory, entry.name)
        const stat = await fs.stat(file).catch(() => null)
        if (stat?.size && stat.size <= 512 * 1024 ** 2)
          candidates.push({ file, size: stat.size, modifiedAt: stat.mtimeMs })
      }
    }
    candidates.sort((a, b) => b.modifiedAt - a.modifiedAt)
    for (const candidate of candidates.slice(0, 40)) {
      try {
        await noLinks(project.path, candidate.file)
        let kind: CreationArtifact['kind'] | undefined
        if (project.kind === 'modpack' && /\.(mrpack|zip)$/i.test(candidate.file)) {
          const pack = await this.instances.inspectPack(candidate.file)
          if (typeof pack.minecraft === 'string' && pack.minecraft) kind = 'modpack'
        } else if (project.kind !== 'modpack' && /\.jar$/i.test(candidate.file)) {
          let descriptor = false,
            classes = false
          await walkZip(candidate.file, async (_zip, entry) => {
            descriptor ||= [
              'fabric.mod.json',
              'quilt.mod.json',
              'META-INF/mods.toml',
              'META-INF/neoforge.mods.toml',
              'mcmod.info',
              'plugin.yml',
              'paper-plugin.yml',
              'velocity-plugin.json'
            ].includes(entry.fileName)
            classes ||= entry.fileName.endsWith('.class')
          })
          if (descriptor && classes) kind = project.kind === 'server-plugin' ? 'other' : 'mods'
        } else if (project.kind !== 'modpack' && /\.zip$/i.test(candidate.file)) {
          let pack = false,
            shader = false
          await walkZip(candidate.file, async (_zip, entry) => {
            pack ||= entry.fileName === 'pack.mcmeta'
            shader ||= entry.fileName.startsWith('shaders/')
          })
          if (shader) kind = 'shaderpacks'
          else if (pack) kind = 'resourcepacks'
        }
        if (!kind) continue
        project.artifacts.push({
          id: identity(`${candidate.file}:${candidate.size}:${candidate.modifiedAt}`),
          path: candidate.file,
          name: path.basename(candidate.file),
          kind,
          size: candidate.size,
          modifiedAt: candidate.modifiedAt
        })
        if (project.artifacts.length >= 12) break
      } catch {
        project.note = '有产物未通过检查，请在作者端重新构建或导出。'
      }
    }
  }

  async project(id: string): Promise<LocalCreation> {
    const project = (await this.list(true)).projects.find((item) => item.id === id)
    if (!project) throw new Error('本机作品已移动或不存在，请刷新创作库')
    return project
  }
  async artifact(
    projectId: string,
    artifactId: string
  ): Promise<{ project: LocalCreation; artifact: CreationArtifact }> {
    const project = await this.project(projectId)
    const artifact = project.artifacts.find((item) => item.id === artifactId)
    if (!artifact) throw new Error('成品已变化，请刷新创作库后重试')
    await noLinks(project.path, artifact.path)
    return { project, artifact }
  }
}
