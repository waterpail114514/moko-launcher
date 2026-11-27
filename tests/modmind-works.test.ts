import { afterEach, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import { MockAgent } from 'undici'
import { configureNetwork, getDispatcher } from '../src/main/network'
import { createZip } from '../src/main/archive'
import { hashFile } from '../src/main/multiplayer'
import { LauncherService } from '../src/main/service'
import { verifiedDownload } from '../src/main/vendor/modmind/downloadService'
import { parseMultiplayerFile } from '../src/shared/multiplayerSchema'

const roots: string[] = [],
  services: LauncherService[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const service of services.splice(0)) {
    await service.tasks.shutdown()
    await service.modmind.shutdown()
  }
  for (const root of roots.splice(0)) {
    if (path.dirname(root) !== os.tmpdir() || !path.basename(root).startsWith('moko-works-test-'))
      throw new Error('cleanup scope')
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5 })
  }
})
async function fixture(category: 'MOD' | 'MODPACK' = 'MOD', wrapped = true) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'moko-works-test-'))
  roots.push(root)
  const service = new LauncherService(path.join(root, 'launcher'), {
    available: () => true,
    encrypt: (value) => Buffer.from(value),
    decrypt: (value) => value.toString()
  })
  services.push(service)
  await service.store.init()
  const folder = path.join(root, 'source')
  await fs.mkdir(folder)
  if (category === 'MOD')
    await fs.writeFile(
      path.join(folder, 'fabric.mod.json'),
      JSON.stringify({
        schemaVersion: 1,
        id: 'samplemod',
        version: '1.0.0',
        name: 'Sample Mod',
        depends: { minecraft: '>=1.21 <1.22' }
      })
    )
  else
    await fs.writeFile(
      path.join(folder, 'modrinth.index.json'),
      JSON.stringify({
        formatVersion: 1,
        game: 'minecraft',
        name: 'Sample Pack',
        versionId: '1.0',
        files: [],
        dependencies: { minecraft: '1.21.1', 'fabric-loader': '0.17.0' }
      })
    )
  const inner = path.join(root, category === 'MOD' ? 'sample.jar' : 'sample.mrpack')
  await createZip(folder, inner)
  let archive = inner,
    artifact = ''
  if (wrapped) {
    const wrapper = path.join(root, 'wrapper')
    await fs.mkdir(path.join(wrapper, 'builds'), { recursive: true })
    artifact = 'builds/' + path.basename(inner)
    await fs.copyFile(inner, path.join(wrapper, artifact))
    archive = path.join(root, 'work.zip')
    await createZip(wrapper, archive)
  }
  let accountId = 'owner-1',
    accepted = true,
    termsVersion = '2026-11',
    denied = false,
    mismatch = false
  const controller = new AbortController()
  vi.spyOn(service.modmind.native, 'publicState', 'get').mockImplementation(() => ({
    phase: 'connected',
    accountId,
    name: 'Author',
    nativeLogin: true
  }))
  vi.spyOn(service.modmind.native, 'connected', 'get').mockReturnValue(true)
  vi.spyOn(service.modmind.native, 'signal', 'get').mockReturnValue(controller.signal)
  const work = {
    id: 'work-1',
    name: 'My Work',
    category,
    reviewStatus: 'VERIFIED',
    marketStatus: 'LISTED',
    canDownload: true,
    latestVersion: {
      id: 'version-1',
      version: '1.0.0',
      fileName: 'work.zip',
      sizeBytes: String((await fs.stat(archive)).size),
      sha256: await hashFile(archive)
    }
  }
  const api = vi
    .spyOn(service.modmind.native, 'community')
    .mockImplementation(async (route = '', options) => {
      options?.signal?.throwIfAborted()
      if (route === '')
        return { user: { id: accountId, username: 'Author' }, termsAccepted: accepted, termsVersion } as any
      if (route === '/terms') {
        if (options?.body) accepted = true
        return {
          version: termsVersion,
          accepted,
          sections: [{ title: 'Terms', text: 'User must consent.' }]
        } as any
      }
      if (route.startsWith('/works?')) return { items: [work], nextCursor: 'opaque+/=' } as any
      if (route.endsWith('/download?versionId=version-1')) {
        if (denied) throw new Error('作品尚未认证或已下架')
        return {
          workId: 'work-1',
          versionId: 'version-1',
          ...work.latestVersion,
          sha256: mismatch ? 'a'.repeat(64) : work.latestVersion.sha256,
          url: 'https://storage.example.test/file.zip?private-signature=temporary-secret'
        } as any
      }
      if (route === '/works/work-1') return { work } as any
      throw new Error('unexpected ' + route)
    })
  const download = vi.spyOn(verifiedDownload, 'download').mockImplementation(async (request) => {
    expect(request.sources[0]).not.toHaveProperty('headers')
    expect(request.expectedHash).toEqual({ algorithm: 'sha256', value: work.latestVersion.sha256 })
    request.signal?.throwIfAborted()
    await fs.mkdir(path.dirname(request.destination), { recursive: true })
    await fs.copyFile(archive, request.destination)
    return { path: request.destination } as any
  })
  return {
    root,
    service,
    work,
    archive,
    artifact,
    api,
    download,
    controller,
    deny: () => {
      denied = true
    },
    mismatch: () => {
      mismatch = true
    },
    switchAccount: () => {
      accountId = 'owner-2'
      controller.abort()
    },
    terms: (value: boolean, version = termsVersion) => {
      accepted = value
      termsVersion = version
    }
  }
}

it('作品按账号查询与不透明游标分页，协议只在明确接受当前版本时提交', async () => {
  const f = await fixture()
  f.terms(false)
  expect((await f.service.invoke('modmind.community.state')).termsAccepted).toBe(false)
  const terms = await f.service.invoke('modmind.community.terms')
  expect(terms.sections).toHaveLength(1)
  expect(f.api.mock.calls.some(([route, options]) => route === '/terms' && options?.body)).toBe(false)
  f.terms(false, 'new-version')
  await expect(f.service.invoke('modmind.community.acceptTerms', { version: terms.version })).rejects.toThrow(
    '已更新'
  )
  await f.service.invoke('modmind.community.acceptTerms', { version: 'new-version' })
  const list = await f.service.invoke('modmind.works.list', {
    query: '茉可',
    category: 'MOD',
    cursor: 'opaque+/='
  })
  expect(list.nextCursor).toBe('opaque+/=')
  const call = f.api.mock.calls.find(([route]) => route?.startsWith('/works?'))![0]!
  const params = new URLSearchParams(call.split('?')[1])
  expect(params.get('scope')).toBe('mine')
  expect(params.get('q')).toBe('茉可')
  expect(params.get('cursor')).toBe('opaque+/=')
  await f.service.invoke('modmind.works.list', { scope: 'verified', category: 'MODPACK' })
  expect(new URLSearchParams(f.api.mock.calls.at(-1)![0]!.split('?')[1]).get('scope')).toBe('verified')
  await expect(f.service.invoke('modmind.works.list', { scope: 'other-users-private' })).rejects.toThrow(
    '作品范围无效'
  )
})

it('详情读取封面、分段介绍与有界版本记录，浏览不申请下载许可', async () => {
  const f = await fixture()
  const historical = {
    ...f.work.latestVersion,
    id: 'old-version',
    version: '0.9',
    releaseNotes: '修复一\r\n修复二\u0000',
    createdAt: '2026-11-10T00:00:00Z'
  }
  f.api.mockResolvedValueOnce({
    work: {
      ...f.work,
      imageUrl: '/community/covers/中文.png',
      author: { username: 'Author', avatarUrl: 'https://images.example.test/avatar.png' },
      description: '第一段\r\n\r\n第二段\t内容\u0000',
      downloadCount: 42,
      updatedAt: '2026-11-15T00:00:00Z',
      versions: [historical, historical, { ...historical, id: '../bad' }]
    }
  } as any)
  const detail = await f.service.invoke('modmind.works.detail', { workId: f.work.id })
  expect(detail).toMatchObject({
    imageUrl: 'https://ether-studio.top/community/covers/%E4%B8%AD%E6%96%87.png',
    authorAvatarUrl: 'https://images.example.test/avatar.png',
    description: '第一段\n\n第二段\t内容',
    downloadCount: 42,
    updatedAt: '2026-11-15T00:00:00.000Z'
  })
  expect(detail.versions.map((entry: any) => entry.id)).toEqual(['version-1', 'old-version'])
  expect(detail.versions[1].releaseNotes).toBe('修复一\n修复二')
  expect(f.download).not.toHaveBeenCalled()
  expect(f.api.mock.calls.every(([route]) => !route?.includes('/download'))).toBe(true)
  for (const imageUrl of [
    '',
    null,
    'javascript:alert(1)',
    'http://example.test/a',
    'https://user:password@example.test/a'
  ]) {
    f.api.mockResolvedValueOnce({
      work: { ...f.work, imageUrl, description: 'x'.repeat(200001), versions: [] }
    } as any)
    const value = await f.service.works.detail(f.work.id)
    expect(value.imageUrl).toBeUndefined()
    expect(value.description).toHaveLength(200000)
  }
  f.api.mockResolvedValueOnce({ work: { ...f.work, id: 'another-work' } } as any)
  await expect(f.service.works.detail(f.work.id)).rejects.toThrow('与所选作品不同')
})

it('列表补读完整介绍中的版本，提示缓存按账号和作品更新隔离；详情失败保留列表', async () => {
  const f = await fixture()
  Object.assign(f.work, { description: '1.20.1forge\n元素武器。', updatedAt: '2026-11-16T01:00:00Z' })
  const list = await f.service.works.list('', undefined, undefined, false)
  expect(list.items[0].compatibility).toEqual({ minecraft: ['1.20.1'], loaders: ['forge'] })
  expect(f.download).not.toHaveBeenCalled()
  const countDetails = () => f.api.mock.calls.filter(([route]) => route === '/works/work-1').length
  expect(countDetails()).toBe(1)
  await f.service.works.list('搜索')
  expect(countDetails()).toBe(1)
  Object.assign(f.work, { description: 'Minecraft 1.21.1 NeoForge', updatedAt: '2026-11-16T02:00:00Z' })
  expect((await f.service.works.list()).items[0].compatibility).toEqual({
    minecraft: ['1.21.1'],
    loaders: ['neoforge']
  })
  expect(countDetails()).toBe(2)
  vi.spyOn(f.service.modmind.native, 'publicState', 'get').mockReturnValue({
    phase: 'connected',
    accountId: 'another-author',
    nativeLogin: true
  })
  await f.service.works.list()
  expect(countDetails()).toBe(3)
  Object.assign(f.work, { updatedAt: '2026-11-16T03:00:00Z' })
  vi.spyOn(f.service.works, 'detail').mockRejectedValue(new Error('暂时连不上详情'))
  expect((await f.service.works.list()).items).toHaveLength(1)
})

it('详情补读超时仍返回作品列表，不拖住浏览', async () => {
  const f = await fixture()
  vi.spyOn(f.service.works, 'detail').mockImplementation(
    (_id, signal) =>
      new Promise((_resolve, reject) => {
        signal!.addEventListener('abort', () => reject(new Error('超时')), { once: true })
      })
  )
  vi.useFakeTimers()
  try {
    const reading = f.service.works.list()
    await vi.advanceTimersByTimeAsync(2501)
    expect((await reading).items).toHaveLength(1)
    expect(f.download).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})

it('真实 ZIP 读取模组成品并写入目标游戏，来源导出为稳定引用；重复安装复用相同文件', async () => {
  const f = await fixture(),
    instance = await f.service.instances.create('Fabric', '1.21.1', 'fabric', '0.17.0')
  const prepared = await f.service.invoke('modmind.works.prepare', {
    workId: f.work.id,
    versionId: f.work.latestVersion.id,
    requestId: randomUUID()
  })
  expect(prepared.artifacts).toMatchObject([
    { name: 'sample.jar', kind: 'mod', loader: 'fabric', artifact: f.artifact }
  ])
  const reference = await f.service.invoke('modmind.works.file', {
    workId: f.work.id,
    versionId: f.work.latestVersion.id,
    artifact: f.artifact
  })
  expect(parseMultiplayerFile(reference)).toEqual(reference)
  expect(JSON.stringify(reference)).not.toMatch(/storage.example|signature|temporary-secret/)
  for (let i = 0; i < 2; i++) {
    await f.service.invoke('modmind.works.install', {
      workId: f.work.id,
      versionId: f.work.latestVersion.id,
      artifact: f.artifact,
      id: instance.id
    })
    await expect.poll(() => f.service.store.state.jobs.at(-1)?.status).not.toBe('running')
    expect(f.service.store.state.jobs.at(-1)?.status).toBe('success')
  }
  expect(await hashFile(await f.service.store.gameFile(instance.id, reference.path))).toBe(reference.sha256)
  const release = await f.service.multiplayer.exportRelease(f.service.store.instance(instance.id), {
    releaseId: '1.0',
    files: [{ path: reference.path }]
  })
  expect(release.requiredMods[0]).toEqual(reference)
  const resolved = await f.service.multiplayer.download(reference, {
    signal: new AbortController().signal,
    report() {}
  })
  expect(await hashFile(resolved)).toBe(reference.sha256)
  await fs.writeFile(await f.service.store.gameFile(instance.id, reference.path), 'modified')
  await expect(
    f.service.multiplayer.exportRelease(f.service.store.instance(instance.id), {
      releaseId: '1.1',
      files: [{ path: reference.path }]
    })
  ).rejects.toThrow('已在本地修改')
})

it('社区模组按 JAR 要求新建游戏，失败后继续同一实例并保留作品来源', async () => {
  const f = await fixture()
  Object.assign(f.work, { summary: 'Minecraft 1.20.1 Forge' })
  vi.spyOn(f.service.game, 'versions').mockResolvedValue({
    data: ['1.20.1', '1.21.1', '1.21.4', '1.22'].map((id) => ({ id, type: 'release' })) as any,
    cached: true,
    stale: false
  })
  const game = vi
    .spyOn(f.service.game, 'install')
    .mockRejectedValueOnce(new Error('游戏网络断开'))
    .mockResolvedValue(undefined)
  const input = { workId: 'work-1', versionId: 'version-1', artifact: f.artifact, newInstance: true }
  const result = await f.service.invoke('modmind.works.install', input)
  await expect.poll(() => f.service.store.state.jobs.at(-1)?.status).toBe('failed')
  expect(f.service.store.instance(result.instance.id)).toMatchObject({
    minecraft: '1.21.4',
    loader: 'fabric',
    status: 'error',
    contentInstall: { complete: false }
  })
  await f.service.invoke('instance.install', { id: result.instance.id })
  await expect.poll(() => f.service.store.state.jobs.at(-1)?.status).toBe('success')
  expect(game).toHaveBeenCalledTimes(2)
  expect(f.service.store.state.instances).toHaveLength(1)
  expect(f.service.store.instance(result.instance.id)).toMatchObject({
    status: 'ready',
    contentInstall: { complete: true },
    communityFiles: { 'mods/sample.jar': { projectId: 'work-1', fileId: 'version-1' } }
  })
  expect(await hashFile(await f.service.store.gameFile(result.instance.id, 'mods/sample.jar'))).toBe(
    await hashFile(path.join(f.root, 'sample.jar'))
  )
})

it('社区新建在版本或加载器不符合成品时阻止创建，缺少信息时可手动指定', async () => {
  const f = await fixture()
  const input = { workId: 'work-1', versionId: 'version-1', artifact: f.artifact, newInstance: true }
  await expect(
    f.service.invoke('modmind.works.install', { ...input, game: '1.20.1', loader: 'fabric' })
  ).rejects.toThrow('要求不匹配')
  await expect(
    f.service.invoke('modmind.works.install', { ...input, game: '1.21.1', loader: 'forge' })
  ).rejects.toThrow('要求不匹配')
  expect(f.service.store.state.instances).toHaveLength(0)
  vi.spyOn(f.service.game, 'install').mockResolvedValue(undefined)
  await f.service.invoke('modmind.works.install', { ...input, game: '1.21.1', loader: 'fabric' })
  await expect.poll(() => f.service.store.state.jobs.at(-1)?.status).toBe('success')
})

it('新建社区游戏时切换账号立即中止环境安装，成品不写入实例', async () => {
  const f = await fixture()
  const game = vi.spyOn(f.service.game, 'install').mockImplementation(async (_id, context) => {
    await new Promise<void>((_, reject) => {
      context.signal.addEventListener('abort', () => reject(new Error('账号已切换')), { once: true })
      context.signal.throwIfAborted()
    })
  })
  const result = await f.service.invoke('modmind.works.install', {
    workId: 'work-1',
    versionId: 'version-1',
    artifact: f.artifact,
    newInstance: true,
    game: '1.21.1',
    loader: 'fabric'
  })
  await expect.poll(() => game.mock.calls.length).toBe(1)
  f.switchAccount()
  await expect.poll(() => f.service.store.state.jobs.at(-1)?.status).toBe('failed')
  expect(f.service.store.instance(result.instance.id).status).toBe('error')
  expect(await f.service.content.list(result.instance.id, 'mods')).toEqual([])
})

it('直接发布的整合包读取运行环境并创建独立实例', async () => {
  const f = await fixture('MODPACK', false)
  vi.spyOn(f.service.game, 'install').mockResolvedValue(undefined)
  const prepared = await f.service.works.prepare('work-1', 'version-1')
  expect(prepared.artifacts[0]).toMatchObject({
    kind: 'modpack',
    minecraft: '1.21.1',
    loader: 'fabric',
    artifact: ''
  })
  await f.service.invoke('modmind.works.install', { workId: 'work-1', versionId: 'version-1' })
  await expect.poll(() => f.service.store.state.jobs.at(-1)?.status).not.toBe('running')
  expect(f.service.store.state.jobs.at(-1)).toMatchObject({
    status: 'success',
    input: { id: expect.any(String) }
  })
  expect(f.service.store.state.instances[0]).toMatchObject({
    minecraft: '1.21.1',
    loader: 'fabric',
    pack: { complete: true },
    communityPack: { projectId: 'work-1', fileId: 'version-1' }
  })
})

it('每次安装重新授权，拒绝过期版本和篡改清单；取消与切换账号阻止后续写入', async () => {
  const f = await fixture()
  const ref = await f.service.works.multiplayerFile('work-1', 'version-1', f.artifact)
  const context = { signal: new AbortController().signal, report() {} }
  await expect(f.service.works.resolve({ ...ref, sha256: 'b'.repeat(64) }, context)).rejects.toThrow(
    '校验值不同'
  )
  await expect(f.service.works.prepare('work-1', 'old-version')).rejects.toThrow('版本已更新')
  f.deny()
  await expect(f.service.multiplayer.download(ref, context)).rejects.toThrow('尚未认证')
  f.switchAccount()
  await expect(f.service.works.prepare('work-1', 'version-1')).rejects.toThrow()
  expect(() =>
    parseMultiplayerFile({ ...ref, source: { ...ref.source, artifact: '../escape.jar' } })
  ).toThrow()
})

it('实际下载器接收无账号凭据的短期存储链接，校验字节与 SHA-256；直接模组使用独立文件名', async () => {
  const f = await fixture('MOD', false)
  f.download.mockRestore()
  const previous = getDispatcher(),
    mock = new MockAgent()
  mock.disableNetConnect()
  configureNetwork(mock)
  try {
    const payload = await fs.readFile(f.archive)
    mock
      .get('https://storage.example.test')
      .intercept({ method: 'GET', path: '/file.zip?private-signature=temporary-secret' })
      .reply((options) => {
        expect(JSON.stringify(options.headers).toLowerCase()).not.toMatch(
          /authorization|cookie|mml_a_|mml_r_/
        )
        return {
          statusCode: 200,
          data: payload,
          responseOptions: {
            headers: { 'content-length': String(payload.length), 'content-type': 'application/zip' }
          }
        }
      })
    const prepared = await f.service.works.prepare('work-1', 'version-1')
    expect(prepared.artifacts[0]).toMatchObject({
      name: 'My Work-1.0.0-work-1.jar',
      kind: 'mod',
      artifact: '',
      sha256: f.work.latestVersion.sha256
    })
    mock.assertNoPendingInterceptors()
  } finally {
    configureNetwork(previous)
    await mock.close()
  }
})
