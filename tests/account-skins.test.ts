import { afterEach, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { verify } from 'node:crypto'
import { Store } from '../src/main/storage'
import { Accounts } from '../src/main/accounts'
import { AccountSkins, skinDimensions } from '../src/main/accountSkins'
import { OfflineSkin } from '../src/main/offlineSkin'
import * as network from '../src/main/network'
const roots: string[] = [],
  runtimes: OfflineSkin[] = [],
  fixture = path.resolve('tests/fixtures/offline-skin-64.png')
async function make() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'moko-skin-'))
  roots.push(root)
  const store = new Store(root)
  await store.init()
  const accounts = new Accounts(
      store,
      { available: () => true, encrypt: (s) => Buffer.from(s), decrypt: (b) => b.toString() },
      () => {}
    ),
    skins = new AccountSkins(store, (b) => b),
    account = await accounts.addOffline('SkinFixture')
  return { root, store, accounts, skins, account }
}
afterEach(async () => {
  vi.restoreAllMocks()
  for (const runtime of runtimes.splice(0)) await runtime.close()
  for (const root of roots.splice(0)) {
    if (!path.resolve(root).startsWith(path.join(os.tmpdir(), 'moko-skin-')))
      throw new Error('Invalid cleanup')
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
it('接受新旧 PNG 皮肤，拒绝尺寸错误、非 PNG 与过大的数据', async () => {
  expect(skinDimensions(await fs.readFile(fixture))).toEqual({ width: 64, height: 64 })
  expect(skinDimensions(await fs.readFile('tests/fixtures/offline-skin-32.png'))).toEqual({
    width: 64,
    height: 32
  })
  expect(() => skinDimensions(Buffer.from('not a PNG'))).toThrow('PNG')
  const broken = await fs.readFile(fixture)
  broken.writeUInt32BE(128, 16)
  expect(() => skinDimensions(broken)).toThrow('64×64')
  expect(() => skinDimensions(Buffer.alloc(1024 * 1024 + 1))).toThrow('PNG')
})
it('取消皮肤预览保持原账号和磁盘状态，保存后改名保留 UUID 并独立存储皮肤', async () => {
  const { store, skins, account, root } = await make(),
    originalUuid = account.uuid
  expect(await skins.preview(fixture)).toMatch(/^data:image\/png;base64,/)
  expect(store.state.accounts[0].skin).toBeUndefined()
  await expect(fs.stat(path.join(root, 'account-skins'))).rejects.toMatchObject({ code: 'ENOENT' })
  const edited = await skins.patch(account.id, { name: 'EditedFixture', skinPath: fixture, model: 'slim' })
  expect(edited.uuid).toBe(originalUuid)
  expect(edited.name).toBe('EditedFixture')
  expect(edited.skin?.model).toBe('slim')
  expect(await skins.read(account.id, edited.skin!.file)).toEqual(await fs.readFile(fixture))
  const reloaded = new Store(root)
  await reloaded.init()
  expect(reloaded.state.accounts[0]).toEqual(edited)
  await skins.patch(account.id, { resetSkin: true })
  expect(store.state.accounts[0].skin).toBeUndefined()
})
it('用户输入、重复名称和路径越界不会改写账号，皮肤按账号范围读取', async () => {
  const { store, accounts, skins, account } = await make(),
    other = await accounts.addOffline('OtherFixture')
  await expect(skins.patch(account.id, { name: 'OtherFixture' })).rejects.toThrow('已存在')
  await expect(skins.patch(account.id, { name: '../bad' })).rejects.toThrow('用户名')
  await expect(skins.patch(account.id, { model: 'bad' })).rejects.toThrow('模型')
  await expect(skins.preview('relative.png')).rejects.toThrow('PNG')
  const updated = await skins.patch(account.id, { skinPath: fixture })
  await expect(skins.read(other.id, updated.skin!.file)).rejects.toThrow('路径')
  await expect(skins.read(account.id, '../state.json')).rejects.toThrow('路径')
  expect(store.state.accounts[0].name).toBe('SkinFixture')
})
it('离线改名后再次添加旧名称会提示使用原档案，避免产生重复 UUID', async () => {
  const { skins, accounts, account } = await make()
  await skins.patch(account.id, { name: 'RenamedFixture' })
  await expect(accounts.addOffline('SkinFixture')).rejects.toThrow('档案已存在')
})
it('正版名称与皮肤通过官方档案管理，本地编辑入口只读', async () => {
  const { store, skins, account } = await make()
  await store.update((s) => {
    s.accounts[0].kind = 'microsoft'
  })
  await expect(skins.patch(account.id, { name: 'Edited' })).rejects.toThrow('正版账号')
  expect(store.state.accounts[0].name).toBe('SkinFixture')
})
it('正版皮肤只允许官方材质地址，失败可重试且不泄露本机文件', async () => {
  const { store, skins, account } = await make(),
    bytes = await fs.readFile(fixture)
  await store.update((s) => {
    s.accounts[0].kind = 'microsoft'
  })
  let url = 'http://127.0.0.1/secret.png'
  const fetcher = vi.spyOn(network, 'requestFetch').mockImplementation(async (target) => {
    if (String(target).includes('sessionserver.mojang.com'))
      return Response.json({
        properties: [
          {
            name: 'textures',
            value: Buffer.from(
              JSON.stringify({ textures: { SKIN: { url, metadata: { model: 'slim' } } } })
            ).toString('base64')
          }
        ]
      })
    return new Response(new Uint8Array(bytes))
  })
  await expect(skins.refresh(account.id, true)).rejects.toThrow('地址无效')
  expect(fetcher).toHaveBeenCalledTimes(1)
  url = 'http://textures.minecraft.net/texture/' + 'a'.repeat(64)
  const updated = await skins.refresh(account.id, true)
  expect(updated.skin).toMatchObject({ model: 'slim', source: 'official' })
  expect(String(fetcher.mock.calls[2][0])).toMatch(/^https:\/\/textures\.minecraft\.net\//)
})
it('本机皮肤通过签名档案与 PNG 返回，隔离路径并拒绝登录认证；正版账号不附加组件', async () => {
  const { skins, account } = await make(),
    updated = await skins.patch(account.id, { skinPath: fixture, model: 'slim' }),
    runtime = new OfflineSkin(skins, path.resolve('assets/runtime/authlib-injector-1.2.8.jar'))
  runtimes.push(runtime)
  expect(await runtime.arguments({ ...account, kind: 'microsoft' })).toEqual([])
  const dry = await runtime.arguments(updated, true)
  expect(dry[0]).toContain('127.0.0.1:1/preview/')
  const args = await runtime.arguments(updated),
    api = args[0].slice(args[0].indexOf('=') + 1)
  const metadata = await fetch(api).then((r) => r.json()),
    profile = await fetch(api + 'sessionserver/session/minecraft/profile/' + account.uuid).then((r) =>
      r.json()
    ),
    property = profile.properties[0]
  expect(
    verify(
      'RSA-SHA1',
      Buffer.from(property.value),
      metadata.signaturePublickey,
      Buffer.from(property.signature, 'base64')
    )
  ).toBe(true)
  const texture = JSON.parse(Buffer.from(property.value, 'base64').toString()).textures.SKIN
  expect(texture.metadata.model).toBe('slim')
  expect(Buffer.from(await fetch(texture.url).then((r) => r.arrayBuffer()))).toEqual(
    await fs.readFile(fixture)
  )
  expect((await fetch(new URL('/outside', api))).status).toBe(404)
  expect((await fetch(api, { headers: { Origin: 'https://example.com' } })).status).toBe(404)
  expect((await fetch(api + 'authserver/authenticate', { method: 'POST' })).status).toBe(403)
})
