import { afterEach, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createHash } from 'node:crypto'
import { generateArguments, LaunchPrecheck, MinecraftFolder } from '@xmcl/core'
import { atomicJson, Store } from '../src/main/storage'
import { Instances } from '../src/main/instances'
import { inspectLocalGame, resolveLocalVersion } from '../src/main/localGame'
import { javaMajorFor } from '../src/main/java'

const roots: string[] = []
async function temp() {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'moko-local-game-')))
  roots.push(root)
  return root
}
afterEach(async () => {
  for (const root of roots.splice(0)) {
    if (!path.resolve(root).startsWith(path.join(await fs.realpath(os.tmpdir()), 'moko-local-game-')))
      throw new Error('清理范围错误')
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
async function version(root: string, id: string, extra: Record<string, unknown> = {}) {
  const jar = Buffer.from('small client fixture for ' + id)
  const file = path.join(root, 'versions', id, id + '.json')
  await atomicJson(file, {
    id,
    clientVersion: '1.20.1',
    mainClass: 'net.minecraft.client.main.Main',
    libraries: [],
    arguments: {
      jvm: ['-cp', '${classpath}'],
      game: ['--version', '${version_name}', '--gameDir', '${game_directory}']
    },
    downloads: { client: { sha1: createHash('sha1').update(jar).digest('hex') } },
    ...extra
  })
  await fs.writeFile(path.join(path.dirname(file), id + '.jar'), jar)
  return file
}

it('中文、空格和全角标点名称保留，识别真实版本并原位接入隔离目录', async () => {
  const root = await temp(),
    source = path.join(root, '游戏/pcl_/.minecraft'),
    id = '随便玩玩！ Fabric 版'
  const json = await version(source, id, { libraries: [{ name: 'net.fabricmc:fabric-loader:0.19.3' }] })
  const before = await fs.readFile(json),
    versionRoot = path.dirname(json)
  await fs.mkdir(path.join(versionRoot, 'PCL'))
  await fs.writeFile(path.join(versionRoot, 'PCL/Setup.ini'), 'VersionArgumentIndieV2:True\n')
  await fs.mkdir(path.join(versionRoot, 'mods'))
  await fs.writeFile(path.join(versionRoot, 'mods/isolated.jar'), 'isolated-mod')
  await atomicJson(path.join(versionRoot, 'config/settings.json'), { volume: 2 })
  await fs.mkdir(path.join(versionRoot, 'saves/世界'), { recursive: true })
  await fs.writeFile(path.join(versionRoot, 'saves/世界/level.dat'), 'world')
  await fs.mkdir(path.join(source, 'mods'))
  await fs.writeFile(path.join(source, 'mods/shared.jar'), 'wrong-instance')
  const inspected = await inspectLocalGame(path.join(root, '游戏'))
  expect(inspected.root).toBe(source)
  expect(inspected.versions).toMatchObject([
    { id, game: '1.20.1', loader: 'fabric', loaderVersion: '0.19.3', isolated: true }
  ])
  expect((await inspectLocalGame(versionRoot)).preferredVersion).toBe(id)
  const store = new Store(path.join(root, 'moko'))
  await store.init()
  await new Instances(store).importDirectory(source, id, '', {
    signal: new AbortController().signal,
    report: () => {}
  })
  const item = store.state.instances[0]
  expect(item).toMatchObject({
    name: id,
    minecraft: '1.20.1',
    loader: 'fabric',
    loaderVersion: '0.19.3',
    status: 'ready',
    versionId: id,
    resourceRoot: source
  })
  expect(javaMajorFor(item.minecraft)).toBe(17)
  expect(item.local?.gamePath).toBe(versionRoot)
  expect(store.game(item.id)).toBe(versionRoot)
  expect(await fs.readdir(path.join(store.root, 'instances', item.id, 'game'))).toEqual([])
  expect(await fs.readFile(await store.gameFile(item.id, 'mods/isolated.jar'), 'utf8')).toBe('isolated-mod')
  expect(await fs.readFile(await store.gameFile(item.id, 'saves/世界/level.dat'), 'utf8')).toBe('world')
  expect(await fs.stat(await store.gameFile(item.id, 'mods/shared.jar')).catch(() => null)).toBeNull()
  expect(await fs.readFile(json)).toEqual(before)
  const resolved = await resolveLocalVersion(source, id)
  expect(resolved.game).toBe('1.20.1')
  const args = await generateArguments({
    version: resolved.version,
    resourcePath: source,
    gamePath: store.game(item.id),
    javaPath: 'fixture-java',
    gameProfile: { name: 'Test', id: '0'.repeat(32) },
    accessToken: '0'
  })
  expect(args.some((arg) => arg.includes(path.join(versionRoot, id + '.jar')))).toBe(true)
  await LaunchPrecheck.checkVersion(MinecraftFolder.from(source), resolved.version, {
    gamePath: store.game(item.id),
    javaPath: 'fixture-java',
    version: resolved.version
  })
})

it('从真实参数识别合并 Forge / NeoForge，明确关闭隔离时使用共享内容', async () => {
  const root = await temp(),
    source = path.join(root, '.minecraft')
  await version(source, '模组', {
    clientVersion: undefined,
    libraries: [{ name: 'net.minecraftforge:fmlloader:1.18.2-40.3.3' }],
    arguments: { game: ['--fml.mcVersion', '1.18.2', '--fml.forgeVersion', '40.3.3'] }
  })
  await version(source, '新锻造！', {
    clientVersion: '1.21.1',
    libraries: [{ name: 'net.neoforged.fancymodloader:loader:4.0.42' }],
    arguments: { game: ['--fml.mcVersion', '1.21.1', '--fml.neoForgeVersion', '21.1.233'] }
  })
  await fs.mkdir(path.join(source, 'versions/模组/PCL'))
  await fs.writeFile(path.join(source, 'versions/模组/PCL/Setup.ini'), 'VersionArgumentIndieV2:False\n')
  await fs.mkdir(path.join(source, 'versions/模组/mods'))
  const inspected = await inspectLocalGame(source)
  expect(inspected.versions.find((v) => v.id === '模组')).toMatchObject({
    game: '1.18.2',
    loader: 'forge',
    loaderVersion: '40.3.3',
    isolated: false,
    contentRoot: source
  })
  expect(inspected.versions.find((v) => v.id === '新锻造！')).toMatchObject({
    game: '1.21.1',
    loader: 'neoforge',
    loaderVersion: '21.1.233'
  })
})

it('继承版本使用原版 JAR，JSON 文件名改动可识别，损坏和循环继承不干扰其他版本', async () => {
  const root = await temp(),
    source = path.join(root, '.minecraft')
  await version(source, '1.20.1')
  await atomicJson(path.join(source, 'versions/改名的 Fabric/old-name.json'), {
    id: 'old-name',
    inheritsFrom: '1.20.1',
    mainClass: 'net.fabricmc.loader.impl.launch.knot.KnotClient',
    libraries: [{ name: 'net.fabricmc:fabric-loader:0.19.3' }]
  })
  await atomicJson(path.join(source, 'versions/循环/循环.json'), { id: '循环', inheritsFrom: '循环' })
  await atomicJson(path.join(source, 'versions/越界/越界.json'), {
    id: '越界',
    inheritsFrom: '../../outside'
  })
  await version(source, '不完整', { clientVersion: '1.21.1' })
  await fs.unlink(path.join(source, 'versions/不完整/不完整.jar'))
  const result = await inspectLocalGame(source)
  expect(result.versions.map((v) => v.id)).toEqual(expect.arrayContaining(['1.20.1', '改名的 Fabric']))
  expect(result.versions).toHaveLength(2)
  const resolved = await resolveLocalVersion(source, '改名的 Fabric')
  expect(resolved).toMatchObject({
    game: '1.20.1',
    loader: 'fabric',
    clientJar: path.join(source, 'versions/1.20.1/1.20.1.jar')
  })
  await expect(resolveLocalVersion(source, '../outside')).rejects.toThrow('路径')
  await expect(resolveLocalVersion(source, '循环')).rejects.toThrow('循环')
  await expect(inspectLocalGame(path.join(source, 'versions/不完整'))).rejects.toThrow('缺少游戏 JAR')
})
