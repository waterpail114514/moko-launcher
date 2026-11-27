import { afterEach, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createZip } from '../src/main/archive'
import { readModMetadata } from '../src/main/modMetadata'
import { Store } from '../src/main/storage'
import { Instances } from '../src/main/instances'
import { Content } from '../src/main/content'
import { CatalogCache } from '../src/main/network'

const roots: string[] = []
async function temp() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'moko-mod-test-'))
  roots.push(root)
  return root
}
afterEach(async () => {
  for (const root of roots.splice(0)) {
    if (!path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep + 'moko-mod-test-'))
      throw new Error('测试目录无效')
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
async function jar(files: Record<string, string | Buffer>) {
  const root = await temp(),
    source = path.join(root, 'source')
  await fs.mkdir(source)
  for (const [name, data] of Object.entries(files)) {
    const file = path.join(source, name)
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, data)
  }
  const file = path.join(root, 'fixture.jar')
  await createZip(source, file)
  return file
}
describe('离线模组元数据', () => {
  it('读取 Fabric 名称、作者、依赖与本地 PNG 图标', async () => {
    const file = await jar({
      'fabric.mod.json': JSON.stringify({
        id: 'moko',
        name: '茉可模组',
        version: '1.2.3',
        description: '中文描述',
        authors: ['Moko', { name: 'Contributor' }],
        icon: 'icon.png',
        depends: { fabricloader: '>=0.15', minecraft: '1.20.1' },
        provides: ['moko_api']
      }),
      'icon.png': Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j7l0AAAAASUVORK5CYII=',
        'base64'
      )
    })
    const metadata = await readModMetadata(file)
    expect(metadata).toMatchObject({
      title: '茉可模组',
      version: '1.2.3',
      authors: 'Moko, Contributor',
      modIds: ['moko', 'moko_api'],
      dependencies: ['fabricloader', 'minecraft'],
      minecraftRequirements: ['1.20.1']
    })
    expect(metadata.icon).toMatch(/^data:image\/png;base64,/)
  })
  it('读取 NeoForge TOML 及 JAR 清单版本', async () => {
    const file = await jar({
      'META-INF/neoforge.mods.toml':
        'modLoader="javafml"\nloaderVersion="[1,)"\n[[mods]]\nmodId="moko"\ndisplayName="Moko Forge"\nversion="${file.jarVersion}"\nauthors="Moko"\n[[dependencies.moko]]\nmodId="minecraft"\ntype="required"\nversionRange="[1.21,1.22)"\n',
      'META-INF/MANIFEST.MF': 'Manifest-Version: 1.0\nImplementation-Version: 2.0.1\n'
    })
    expect(await readModMetadata(file)).toMatchObject({
      title: 'Moko Forge',
      version: '2.0.1',
      modIds: ['moko'],
      dependencies: ['minecraft'],
      minecraftRequirements: ['[1.21,1.22)']
    })
  })
  it('读取 Quilt 与旧 Forge 描述，并在文件损坏时保留列表项', async () => {
    const quilt = await jar({
      'quilt.mod.json': JSON.stringify({
        quilt_loader: {
          id: 'quilt_mod',
          version: '1',
          metadata: { name: 'Quilt Mod', contributors: { Moko: 'Author' } },
          depends: [{ id: 'minecraft', versions: '*' }]
        }
      })
    })
    expect(await readModMetadata(quilt)).toMatchObject({
      title: 'Quilt Mod',
      authors: 'Moko',
      dependencies: ['minecraft'],
      minecraftRequirements: ['*']
    })
    const legacy = await jar({
      'mcmod.info': JSON.stringify([{ modid: 'legacy', name: 'Legacy', version: '1' }])
    })
    expect(await readModMetadata(legacy)).toMatchObject({ title: 'Legacy', modIds: ['legacy'] })
    await fs.writeFile(legacy, 'damaged')
    expect((await readModMetadata(legacy)).metadataError).toBeTruthy()
  })
})
describe('模组批量操作', () => {
  async function setup() {
    const store = new Store(await temp())
    await store.init()
    const instance = await new Instances(store).create('批量操作', '1.20.1', 'fabric')
    const dir = await store.gameFile(instance.id, 'mods')
    await fs.mkdir(dir)
    await fs.writeFile(path.join(dir, 'a.jar'), 'a')
    await fs.writeFile(path.join(dir, 'b.jar'), 'b')
    await store.update((state) => {
      state.instances[0].installedFiles = { 'mods/a.jar': { projectId: 'p', versionId: 'v', hash: 'h' } }
    })
    return { store, instance, dir, content: new Content(store, new CatalogCache(store.root), () => '') }
  }
  it('批量启停同步来源信息，其他实例保持隔离', async () => {
    const { store, instance, dir, content } = await setup()
    const other = await new Instances(store).create('隔离', '1.20.1')
    expect(await content.batch(instance.id, 'mods', ['a.jar', 'b.jar'], 'disable')).toEqual({ changed: 2 })
    expect((await fs.readdir(dir)).sort()).toEqual(['a.jar.disabled', 'b.jar.disabled'])
    expect(store.instance(instance.id).installedFiles?.['mods/a.jar.disabled'].projectId).toBe('p')
    expect(await content.list(other.id, 'mods')).toEqual([])
    await content.batch(instance.id, 'mods', ['a.jar.disabled', 'b.jar.disabled'], 'enable')
    expect((await fs.readdir(dir)).sort()).toEqual(['a.jar', 'b.jar'])
  })
  it('整批预检发现冲突时保留原状', async () => {
    const { instance, dir, content } = await setup()
    await fs.writeFile(path.join(dir, 'b.jar.disabled'), 'existing')
    await expect(content.batch(instance.id, 'mods', ['a.jar', 'b.jar'], 'disable')).rejects.toThrow('已存在')
    expect(await fs.readFile(path.join(dir, 'a.jar'), 'utf8')).toBe('a')
    expect(await fs.readFile(path.join(dir, 'b.jar'), 'utf8')).toBe('b')
  })
  it('批量删除保留文件并清理管理索引，拒绝路径越界', async () => {
    const { store, instance, dir, content } = await setup()
    await expect(content.batch(instance.id, 'mods', ['../outside'], 'remove')).rejects.toThrow()
    await content.batch(instance.id, 'mods', ['a.jar', 'b.jar'], 'remove')
    expect(await fs.readdir(dir)).toEqual([])
    expect(store.instance(instance.id).installedFiles).toEqual({})
    expect((await fs.readdir(path.join(store.root, 'trash/files'))).length).toBe(2)
  })
})
