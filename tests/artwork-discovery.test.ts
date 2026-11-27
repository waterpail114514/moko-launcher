import { afterEach, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Store, atomicJson } from '../src/main/storage'
import { Instances } from '../src/main/instances'
import { Artwork } from '../src/main/artwork'
import { LocalDiscovery, pclFolderPaths } from '../src/main/localDiscovery'

const roots: string[] = [],
  png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jSdwAAAAASUVORK5CYII=',
    'base64'
  ),
  context = () => ({ signal: new AbortController().signal, report: () => {} })
async function workspace() {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'moko-artwork-')))
  roots.push(root)
  const store = new Store(path.join(root, 'data'))
  await store.init()
  return { root, store }
}
afterEach(async () => {
  const temporary = await fs.realpath(os.tmpdir())
  for (const root of roots.splice(0)) {
    if (!path.resolve(root).startsWith(path.join(temporary, 'moko-artwork-'))) throw new Error('清理范围错误')
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

it('自定义图片独立保存并跨重启保留，复制和回收站恢复后仍可读取，重置只影响指定实例', async () => {
  const { root, store } = await workspace(),
    artwork = new Artwork(store, (bytes) => bytes),
    instances = new Instances(store, artwork),
    a = await instances.create('山间小屋', '1.20.1'),
    source = path.join(root, '自选图片.png')
  await fs.writeFile(source, png)
  await artwork.save(a.id, 'project', png)
  await artwork.set(a.id, 'cover', source)
  await artwork.set(a.id, 'icon', source)
  await fs.unlink(source)
  const restored = new Store(store.root)
  await restored.init()
  expect(restored.instance(a.id).artwork).toEqual(store.instance(a.id).artwork)
  expect(await new Artwork(restored).read(a.id, restored.instance(a.id).artwork!.cover!)).toEqual(png)
  await instances.clone(a.id, context())
  const b = store.state.instances.find((item) => item.id !== a.id)!
  expect(await artwork.read(b.id, b.artwork!.icon!)).toEqual(png)
  await artwork.set(a.id, 'cover')
  expect(store.instance(a.id).artwork?.cover).toBeUndefined()
  expect(store.instance(a.id).artwork?.project).toBeDefined()
  expect(store.instance(b.id).artwork?.cover).toBeDefined()
  await instances.remove(b.id)
  await expect(artwork.read(b.id, b.artwork!.icon!)).rejects.toThrow('实例不存在')
  await instances.undelete(b.id)
  expect(await artwork.read(b.id, b.artwork!.icon!)).toEqual(png)
})

it('无效图片、越界图片路径和未知实例均被拒绝，原有图片保留', async () => {
  const { root, store } = await workspace(),
    artwork = new Artwork(store, (bytes) => bytes),
    a = await new Instances(store).create('原版', '1.20.1'),
    source = path.join(root, '损坏.png')
  await artwork.save(a.id, 'cover', png)
  const previous = store.instance(a.id).artwork?.cover
  await fs.writeFile(source, '<svg onload="alert(1)"></svg>')
  await expect(artwork.set(a.id, 'cover', source)).rejects.toThrow('格式无效')
  await expect(artwork.set(a.id, 'icon', path.join(root, 'script.svg'))).rejects.toThrow('请选择')
  await expect(artwork.set(a.id, 'icon', 'relative.png')).rejects.toThrow('请选择')
  await expect(artwork.read(a.id, '../state.json')).rejects.toThrow('路径无效')
  await expect(artwork.save('0'.repeat(36), 'cover', png)).rejects.toThrow('实例不存在')
  expect(store.instance(a.id).artwork?.cover).toBe(previous)
  expect(await artwork.read(a.id, previous!)).toEqual(png)
})

it('目录记录支持中文和空格，实际验证后去重，失效目录不影响结果，缓存可刷新', async () => {
  const { root, store } = await workspace(),
    game = path.join(root, '游戏 目录/.minecraft'),
    appData = path.join(root, 'AppData')
  await atomicJson(path.join(game, 'versions/原版/原版.json'), {
    id: '原版',
    clientVersion: '1.20.1',
    mainClass: 'net.minecraft.client.main.Main',
    libraries: []
  })
  await fs.writeFile(path.join(game, 'versions/原版/原版.jar'), 'client fixture')
  const registryValue = `旧目录>${path.join(root, 'missing')}|自定义名>${game}|重复>${game}|invalid`
  expect(pclFolderPaths(registryValue)).toContain(game)
  let reads = 0
  const discovery = new LocalDiscovery(store, {
    appData,
    launcherDirectory: path.dirname(game),
    recordedFolders: async () => {
      reads++
      return pclFolderPaths(registryValue)
    }
  })
  const found = await discovery.list()
  expect(found).toEqual([{ root: game, versionCount: 1, available: true, checkedAt: expect.any(Number) }])
  await discovery.list()
  expect(reads).toBe(1)
  await discovery.list(true)
  expect(reads).toBe(2)
})
