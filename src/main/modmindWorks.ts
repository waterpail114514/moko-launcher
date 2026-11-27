import { promises as fs } from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { modmindOrigin, type ModMindNative } from './modmindNative'
import type { Store } from './storage'
import { noLinks, within } from './storage'
import type { Instances } from './instances'
import { walkZip, extractZip } from './archive'
import { hashFile } from './multiplayer'
import { readModMetadata } from './modMetadata'
import { verifiedDownload } from './vendor/modmind/downloadService'
import type { TaskContext } from './tasks'
import type { Instance, MultiplayerFile } from '../shared/types'
import { inferCommunityCompatibility } from '../shared/communityCompatibility'
import type {
  ModMindWork,
  ModMindWorkDetail,
  ModMindWorkVersion,
  ModMindCommunityState,
  ModMindTerms,
  ModMindWorksPage,
  ModMindPreparedWork,
  ModMindWorkArtifact,
  ModMindCompatibility
} from '../shared/modmindCommunity'

const identifier = (value: unknown) => {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value))
    throw new Error('ModMind 作品或版本编号无效')
  return value
}
const text = (value: unknown, max = 200) =>
  typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f]/g, '').slice(0, max) : ''
const multiline = (value: unknown, max: number) =>
  typeof value === 'string'
    ? value
        .replace(/\r\n?/g, '\n')
        .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
        .slice(0, max)
    : ''
const date = (value: unknown) =>
  typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : undefined
function imageUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim() || value.length > 4096) return
  try {
    const url = new URL(value, modmindOrigin)
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href
  } catch {
    /* Show the local fallback when the author has no usable cover. */
  }
}
function version(value: any): ModMindWorkVersion | undefined {
  if (!value || typeof value.fileName !== 'string' || !/^\d{1,12}$/.test(String(value.sizeBytes)))
    return undefined
  return {
    id: identifier(value.id),
    version: text(value.version, 80),
    fileName: text(value.fileName, 180),
    sizeBytes: String(value.sizeBytes),
    ...(typeof value.sha256 === 'string' && /^[a-f0-9]{64}$/.test(value.sha256)
      ? { sha256: value.sha256 }
      : {}),
    releaseNotes: multiline(value.releaseNotes, 10000),
    createdAt: date(value.createdAt)
  }
}
function work(value: any): ModMindWork {
  if (!value || !['MOD', 'MODPACK', 'PLUGIN'].includes(value.category))
    throw new Error('ModMind 作品格式无效')
  return {
    id: identifier(value.id),
    name: text(value.name, 160),
    category: value.category,
    summary: text(value.summary, 1000),
    authorName: text(value.author?.username ?? value.author?.displayName ?? value.author?.name, 80),
    authorAvatarUrl: imageUrl(value.author?.avatarUrl),
    imageUrl: imageUrl(value.imageUrl),
    downloadCount:
      Number.isSafeInteger(value.downloadCount) && value.downloadCount >= 0 ? value.downloadCount : undefined,
    createdAt: date(value.createdAt),
    updatedAt: date(value.updatedAt),
    reviewStatus: text(value.reviewStatus),
    marketStatus: text(value.marketStatus),
    frozenUntil: text(value.frozenUntil),
    canDownload: value.canDownload === true,
    latestVersion: version(value.latestVersion),
    compatibility: inferCommunityCompatibility({
      name: value.name,
      summary: value.summary,
      description: value.description,
      fileName: value.latestVersion?.fileName
    })
  }
}
/** Work metadata stays uncached; parsed hints use account-scoped memory, files use verified hashes. */
export class ModMindWorks {
  private previews = new Map<string, AbortController>()
  private readers = new Map<string, Promise<ModMindWorkArtifact[]>>()
  private compatibilityAccount?: string
  private compatibility = new Map<string, { at: number; value?: ModMindCompatibility }>()
  constructor(
    private api: ModMindNative,
    private store: Store,
    private instances: Instances
  ) {}
  async state(): Promise<ModMindCommunityState> {
    const data = await this.api.community('')
    return {
      termsAccepted: data.termsAccepted === true,
      termsVersion: text(data.termsVersion),
      canUpload: data.canUpload === true
    }
  }
  async terms(): Promise<ModMindTerms> {
    const data = await this.api.community('/terms')
    if (
      typeof data.version !== 'string' ||
      !Array.isArray(data.sections) ||
      data.sections.length > 100 ||
      !data.sections.every((part: any) => typeof part.title === 'string' && typeof part.text === 'string')
    )
      throw new Error('作品协议读取失败')
    return {
      version: data.version,
      accepted: data.accepted === true,
      sections: data.sections.map((part: any) => ({
        title: part.title.slice(0, 200),
        text: part.text.slice(0, 100000)
      }))
    }
  }
  async acceptTerms(expected: string) {
    const current = await this.terms()
    if (!expected || current.version !== expected) throw new Error('作品协议已更新，请重新阅读')
    await this.api.community('/terms', { body: { accepted: true } })
    return this.state()
  }
  async list(query = '', category?: string, cursor?: string, mine = true): Promise<ModMindWorksPage> {
    if (
      query.length > 100 ||
      (cursor?.length ?? 0) > 4096 ||
      (category && !['MOD', 'MODPACK'].includes(category))
    )
      throw new Error('作品筛选条件无效')
    const params = new URLSearchParams({ limit: '20', scope: mine ? 'mine' : 'verified' })
    if (query) params.set('q', query)
    if (category) params.set('category', category)
    if (cursor) params.set('cursor', cursor)
    const data = await this.api.community('/works?' + params)
    if (!Array.isArray(data.items) || data.items.length > 50) throw new Error('作品列表格式无效')
    const items: ModMindWork[] = data.items.map(work)
    const account = this.api.publicState.accountId
    if (this.compatibilityAccount !== account) {
      this.compatibility.clear()
      this.compatibilityAccount = account
    }
    // The list omits long descriptions. Read visible works with bounded parallelism and
    // retain only parsed hints in account-scoped memory, never permissions or signed URLs.
    const pending = items.filter((item) => item.category !== 'PLUGIN').slice(0, 20)
    const budget = new AbortController()
    const deadline = setTimeout(() => budget.abort(), 2500)
    try {
      await Promise.all(
        Array.from({ length: Math.min(3, pending.length) }, async () => {
          for (;;) {
            const item = pending.shift()
            if (
              !item ||
              budget.signal.aborted ||
              this.api.signal.aborted ||
              this.api.publicState.accountId !== account
            )
              return
            const key = JSON.stringify([
              item.id,
              item.latestVersion?.id,
              item.updatedAt,
              item.name,
              item.summary
            ])
            const cached = this.compatibility.get(key)
            if (cached && Date.now() - cached.at < 300000) {
              item.compatibility = cached.value
              continue
            }
            try {
              const detail = await this.detail(item.id, budget.signal)
              if (this.api.publicState.accountId !== account || this.api.signal.aborted) return
              item.compatibility = detail.compatibility
              this.compatibility.set(key, { at: Date.now(), value: detail.compatibility })
              while (this.compatibility.size > 256)
                this.compatibility.delete(this.compatibility.keys().next().value!)
            } catch {
              /* Keep list metadata usable when a detail request is unavailable. */
            }
          }
        })
      )
    } finally {
      clearTimeout(deadline)
    }
    if (this.api.signal.aborted || this.api.publicState.accountId !== account)
      throw new Error('ModMind 账号已切换')
    return {
      items,
      ...(typeof data.nextCursor === 'string' ? { nextCursor: data.nextCursor } : {})
    }
  }
  async detail(id: string, signal?: AbortSignal): Promise<ModMindWorkDetail> {
    const value = (await this.api.community('/works/' + identifier(id), { signal })).work
    const summary = work(value)
    if (summary.id !== id) throw new Error('ModMind 作品详情与所选作品不同')
    const versions: ModMindWorkVersion[] = []
    for (const raw of Array.isArray(value.versions) ? value.versions.slice(0, 100) : []) {
      try {
        const entry = version(raw)
        if (entry && !versions.some((old) => old.id === entry.id)) versions.push(entry)
      } catch {
        /* An invalid history item should not hide the current work. */
      }
    }
    if (summary.latestVersion && !versions.some((entry) => entry.id === summary.latestVersion!.id))
      versions.unshift(summary.latestVersion)
    return { ...summary, description: multiline(value.description, 200000), versions }
  }
  private cacheRoot() {
    const id = this.api.publicState.accountId
    if (!id) throw new Error('请先登录 ModMind')
    return path.join(this.store.root, 'community-cache', createHash('sha256').update(id).digest('hex'))
  }
  private async archive(
    id: string,
    fileId: string,
    context?: TaskContext
  ): Promise<{ file: string; root: string }> {
    identifier(id)
    identifier(fileId)
    const accountId = this.api.publicState.accountId
    const data = await this.api.community('/works/' + id + '/download?versionId=' + fileId, {
      signal: context?.signal
    })
    if (
      data.workId !== id ||
      data.versionId !== fileId ||
      !/^[a-f0-9]{64}$/.test(data.sha256) ||
      !/^\d{1,12}$/.test(String(data.sizeBytes))
    )
      throw new Error('作品下载授权与所选版本不同')
    const size = Number(data.sizeBytes)
    if (!Number.isSafeInteger(size) || size <= 0 || size > 524288000) throw new Error('作品文件大小超出限制')
    const url = new URL(data.url)
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('作品下载地址无效')
    const root = path.join(this.cacheRoot(), data.sha256)
    const file = path.join(root, 'download.zip')
    const signal = context?.signal ? AbortSignal.any([context.signal, this.api.signal]) : this.api.signal
    await noLinks(this.store.root, file)
    await fs.mkdir(root, { recursive: true })
    try {
      await verifiedDownload.download({
        destination: file,
        expectedHash: { algorithm: 'sha256', value: data.sha256 },
        maxBytes: size,
        sources: [{ id: 'modmind-community', label: 'ModMind 社区', url: url.href }],
        signal,
        resume: true,
        trackActivity: false,
        onProgress: (p) => context?.report('正在下载 ModMind 作品', p.downloaded, p.total)
      })
      if ((await fs.stat(file)).size !== size) throw new Error('文件大小与授权不同')
    } catch (cause) {
      signal.throwIfAborted()
      throw new Error('ModMind 作品下载失败或校验未通过，请重试')
    }
    if (accountId !== this.api.publicState.accountId) throw new Error('ModMind 账号已切换')
    return { file, root }
  }
  private async artifacts(
    file: string,
    root: string,
    category: 'MOD' | 'MODPACK' | 'PLUGIN',
    baseName: string,
    signal?: AbortSignal
  ): Promise<ModMindWorkArtifact[]> {
    if (category === 'PLUGIN') throw new Error('这个作品是 ModMind 扩展，请在 ModMind 中使用')
    const names: string[] = []
    let direct = false
    await walkZip(file, async (_zip, entry) => {
      signal?.throwIfAborted()
      if (
        category === 'MOD' &&
        [
          'fabric.mod.json',
          'quilt.mod.json',
          'META-INF/mods.toml',
          'META-INF/neoforge.mods.toml',
          'mcmod.info'
        ].includes(entry.fileName)
      )
        direct = true
      if (
        category === 'MODPACK' &&
        ['modrinth.index.json', 'manifest.json', 'mmc-pack.json'].includes(entry.fileName)
      )
        direct = true
      if (
        !entry.fileName.endsWith('/') &&
        (category === 'MOD' ? /\.jar$/i : /\.(zip|mrpack)$/i).test(entry.fileName) &&
        !/(?:-sources|-javadoc|-dev)\./i.test(entry.fileName)
      )
        names.push(entry.fileName)
    })
    const selected = direct ? [''] : names
    if (!selected.length || selected.length > 40)
      throw new Error(
        category === 'MOD'
          ? '作品中没有可用的 Java 模组成品，请在 ModMind 构建后重新发布'
          : '作品中没有可识别的 Java 整合包'
      )
    const results: ModMindWorkArtifact[] = []
    for (const member of selected) {
      const name = member ? path.posix.basename(member) : baseName + (category === 'MOD' ? '.jar' : '.zip')
      if (!/^[^<>:"/\\|?*\x00-\x1f]{1,180}$/.test(name)) throw new Error('作品成品文件名无效')
      const extracted = path.join(root, 'artifacts', createHash('sha256').update(member).digest('hex'))
      const target = path.join(extracted, name)
      if (member) await extractZip(file, extracted, (entry) => (entry === member ? name : undefined), signal)
      else {
        await noLinks(this.store.root, target)
        await fs.mkdir(extracted, { recursive: true })
        const temporary = target + '.part'
        await noLinks(this.store.root, temporary)
        try {
          await fs.copyFile(file, temporary)
          signal?.throwIfAborted()
          await fs.rename(temporary, target)
        } finally {
          await fs.rm(temporary, { force: true })
        }
      }
      if (category === 'MODPACK') {
        try {
          const pack = await this.instances.inspectPack(target)
          results.push({
            artifact: member,
            name,
            kind: 'modpack',
            size: (await fs.stat(target)).size,
            sha256: await hashFile(target, 'sha256', signal),
            minecraft: pack.minecraft,
            loader: pack.loader
          })
        } catch {
          signal?.throwIfAborted() /* Unsupported nested archives can be documentation. */
        }
      } else {
        const metadata = await readModMetadata(target)
        let loader: string | undefined
        await walkZip(target, async (_zip, entry) => {
          signal?.throwIfAborted()
          if (entry.fileName === 'fabric.mod.json') loader = 'fabric'
          if (entry.fileName === 'quilt.mod.json') loader = 'quilt'
          if (entry.fileName === 'META-INF/mods.toml') loader ??= 'forge'
          if (entry.fileName === 'META-INF/neoforge.mods.toml') loader = 'neoforge'
        })
        if (metadata.modIds?.length)
          results.push({
            artifact: member,
            name,
            kind: 'mod',
            size: (await fs.stat(target)).size,
            sha256: await hashFile(target, 'sha256', signal),
            minecraftRequirements: metadata.minecraftRequirements,
            loader
          })
      }
    }
    if (!results.length) throw new Error('作品中没有可安装的 Java 游戏成品')
    return results
  }
  async prepare(id: string, fileId: string, context?: TaskContext): Promise<ModMindPreparedWork> {
    const accountId = this.api.publicState.accountId
    context = {
      report() {},
      ...context,
      signal: context ? AbortSignal.any([context.signal, this.api.signal]) : this.api.signal
    }
    const current = await this.detail(id)
    const selected = current.latestVersion
    if (!selected || selected.id !== fileId) throw new Error('作品版本已更新，请刷新后重选')
    if (!selected.sha256) throw new Error('作品缺少文件校验值')
    const saved = await this.archive(id, fileId, context)
    if (path.basename(saved.root) !== selected.sha256) throw new Error('作品下载授权与版本校验值不同')
    const baseName =
      (current.name + '-' + selected.version).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 120) +
      '-' +
      id.slice(0, 8)
    // Serialize extraction of the same immutable archive across previews and installation tasks.
    const previous = this.readers.get(saved.root)
    const reading = (previous ?? Promise.resolve())
      .catch(() => undefined)
      .then(() => {
        context?.signal.throwIfAborted()
        this.api.signal.throwIfAborted()
        return this.artifacts(
          saved.file,
          saved.root,
          current.category,
          baseName,
          context?.signal ?? this.api.signal
        )
      })
    this.readers.set(saved.root, reading)
    try {
      const artifacts = await reading
      context.signal.throwIfAborted()
      if (accountId !== this.api.publicState.accountId) throw new Error('ModMind 账号已切换')
      return { work: current, version: selected, artifacts }
    } finally {
      if (this.readers.get(saved.root) === reading) this.readers.delete(saved.root)
    }
  }
  async preview(id: string, fileId: string, requestId: string) {
    if (!/^[a-f0-9-]{36}$/.test(requestId) || this.previews.has(requestId) || this.previews.size >= 8)
      throw new Error('作品读取请求无效或过多')
    const controller = new AbortController()
    this.previews.set(requestId, controller)
    try {
      return await this.prepare(id, fileId, {
        signal: AbortSignal.any([controller.signal, this.api.signal]),
        report() {}
      })
    } finally {
      this.previews.delete(requestId)
    }
  }
  cancelPreview(requestId: string) {
    this.previews.get(requestId)?.abort()
  }
  async file(id: string, fileId: string, member: string, context?: TaskContext) {
    const prepared = await this.prepare(id, fileId, context)
    const artifact = prepared.artifacts.find((value) => value.artifact === member)
    if (!artifact) throw new Error('清单指定的作品成品已不可用，请联系服主更新清单')
    const base = this.cacheRoot()
    // Authorization already validated the immutable version; locate by its package checksum.
    const target = within(
      base,
      prepared.version.sha256! +
        '/artifacts/' +
        createHash('sha256').update(member).digest('hex') +
        '/' +
        artifact.name
    )
    return { prepared, artifact, path: target }
  }
  async multiplayerFile(
    id: string,
    fileId: string,
    member: string,
    context?: TaskContext
  ): Promise<MultiplayerFile> {
    const { artifact } = await this.file(id, fileId, member, context)
    return {
      path: (artifact.kind === 'mod' ? 'mods/' : '') + artifact.name,
      sha256: artifact.sha256,
      source: { provider: 'modmind', projectId: id, fileId, ...(member ? { artifact: member } : {}) }
    }
  }
  async resolve(file: MultiplayerFile, context: TaskContext, instance?: Instance) {
    if (file.source.provider !== 'modmind') throw new Error('作品来源无效')
    const result = await this.file(
      file.source.projectId,
      file.source.fileId,
      file.source.artifact ?? '',
      context
    )
    if (
      result.artifact.sha256 !== file.sha256 ||
      (file.path.startsWith('mods/') && result.artifact.kind !== 'mod')
    )
      throw new Error('ModMind 作品成品与清单校验值不同，请联系服主更新')
    if (
      instance &&
      result.artifact.kind === 'mod' &&
      (instance.loader === 'vanilla' ||
        (result.artifact.loader && result.artifact.loader !== instance.loader))
    )
      throw new Error('ModMind 模组加载器与清单游戏不匹配：' + file.path)
    return result.path
  }
}
