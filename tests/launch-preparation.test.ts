import { afterEach, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createHash } from 'node:crypto'
import { generateArguments, type ResolvedVersion } from '@xmcl/core'
import { launchUsesHashedAssets, prepareFirstLaunchOptions } from '../src/main/launchPreparation'
import { resolveLocalVersion } from '../src/main/localGame'
import { atomicJson } from '../src/main/storage'
const roots: string[] = []
afterEach(async () => {
  const temp = await fs.realpath(os.tmpdir())
  for (const root of roots.splice(0)) {
    if (!root.startsWith(path.join(temp, 'moko-launch-assets-'))) throw new Error('清理范围错误')
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
async function fixture() {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'moko-launch-assets-')))
  roots.push(root)
  const bytes = Buffer.from(
      JSON.stringify({ objects: { 'icons/icon_256x256.png': { hash: '1'.repeat(40), size: 10 } } })
    ),
    sha1 = createHash('sha1').update(bytes).digest('hex'),
    version = { assets: '34', assetIndex: { id: '34', sha1 } } as ResolvedVersion
  await fs.mkdir(path.join(root, 'assets/indexes'), { recursive: true })
  return { root, bytes, sha1, version }
}

it('PCL 数字索引实际生成 --assetIndex 34，保留隔离存档目录和原始文件', async () => {
  const { root, bytes, sha1 } = await fixture(),
    id = '改名后的游戏'
  await fs.writeFile(path.join(root, 'assets/indexes/34.json'), bytes)
  await atomicJson(path.join(root, 'versions', id, id + '.json'), {
    id,
    clientVersion: '26.3',
    mainClass: 'net.minecraft.client.main.Main',
    libraries: [],
    assets: '34',
    assetIndex: { id: '34', sha1 },
    arguments: {
      jvm: ['-cp', '${classpath}'],
      game: [
        '--assetIndex',
        '${assets_index_name}',
        '--assetsDir',
        '${assets_root}',
        '--gameDir',
        '${game_directory}'
      ]
    }
  })
  await fs.writeFile(path.join(root, 'versions', id, id + '.jar'), 'fixture')
  const resolved = await resolveLocalVersion(root, id),
    gamePath = path.join(root, 'versions', id),
    args = await generateArguments({
      version: resolved.version,
      resourcePath: root,
      gamePath,
      javaPath: 'java',
      gameProfile: { name: 'QA', id: '0'.repeat(32) },
      accessToken: '0',
      useHashAssetsIndex: await launchUsesHashedAssets(root, resolved.version)
    })
  expect(args[args.indexOf('--assetIndex') + 1]).toBe('34')
  expect(args[args.indexOf('--assetsDir') + 1]).toBe(path.join(root, 'assets'))
  expect(args[args.indexOf('--gameDir') + 1]).toBe(gamePath)
  expect(await fs.readFile(path.join(root, 'assets/indexes/34.json'))).toEqual(bytes)
  expect(await fs.stat(path.join(root, 'assets/indexes', sha1 + '.json')).catch(() => null)).toBeNull()
})

it('支持哈希索引，拒绝过期数字索引和损坏 JSON，缺失时给出修复提示', async () => {
  const { root, bytes, sha1, version } = await fixture()
  await fs.writeFile(path.join(root, 'assets/indexes/34.json'), '{}')
  await expect(launchUsesHashedAssets(root, version)).rejects.toThrow('校验并修复')
  await fs.writeFile(path.join(root, 'assets/indexes', sha1 + '.json'), bytes)
  expect(await launchUsesHashedAssets(root, version)).toBe(true)
  await fs.writeFile(path.join(root, 'assets/indexes', sha1 + '.json'), 'broken')
  await expect(launchUsesHashedAssets(root, version)).rejects.toThrow('校验并修复')
})

it('新游戏首次关闭旁白与无障碍引导，已有配置逐字保留', async () => {
  const { root } = await fixture()
  await prepareFirstLaunchOptions(root)
  expect(await fs.readFile(path.join(root, 'options.txt'), 'utf8')).toBe(
    'narrator:0\nonboardAccessibility:false\n'
  )
  const configured = 'narrator:2\nlang:zh_cn\nresourcePacks:["my-pack"]\n'
  await fs.writeFile(path.join(root, 'options.txt'), configured)
  await prepareFirstLaunchOptions(root)
  expect(await fs.readFile(path.join(root, 'options.txt'), 'utf8')).toBe(configured)
})
