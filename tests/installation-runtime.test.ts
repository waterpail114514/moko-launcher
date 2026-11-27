import { expect, it } from 'vitest'
import {
  communityGames,
  communityRuntime,
  matchesModMinecraft,
  resourceRuntime
} from '../src/shared/installationRuntime'
import type { GameVersion, ResourceVersion } from '../src/shared/types'
import type { ModMindWorkArtifact } from '../src/shared/modmindCommunity'
const artifact: ModMindWorkArtifact = {
  artifact: '',
  name: 'mod.jar',
  kind: 'mod',
  size: 1,
  sha256: '',
  loader: 'fabric',
  minecraftRequirements: ['>=1.20.1 <1.21']
}
const versions = ['1.20.1', '1.21.1', '1.20.6', '26.1'].map((id) => ({
  id,
  type: 'release'
})) as GameVersion[]

it('资源优先选正式游戏版本，模组选择受支持加载器，资源包选择原版', () => {
  const version = {
    game_versions: ['1.20.1', '1.21.1', '26w01a'],
    loaders: ['forge', 'fabric']
  } as ResourceVersion
  expect(resourceRuntime(version, 'mod')).toEqual({ minecraft: '1.21.1', loader: 'fabric' })
  expect(resourceRuntime(version, 'mod', '1.20.1', 'forge').loader).toBe('forge')
  expect(resourceRuntime(version, 'resourcepack').loader).toBe('vanilla')
  expect(() => resourceRuntime(version, 'mod', '1.19')).toThrow('不支持')
  expect(() => resourceRuntime(version, 'mod', '', 'quilt')).toThrow('加载器')
})
it('Iris 光影自动选 Fabric，OptiFine 专用光影给出明确环境要求', () => {
  const version = { game_versions: ['1.20.1'], loaders: ['iris', 'optifine'] } as ResourceVersion
  expect(resourceRuntime(version, 'shader').loader).toBe('fabric')
  expect(() => resourceRuntime({ ...version, loaders: ['optifine'] }, 'shader')).toThrow('OptiFine')
})
it('匹配 Fabric/Quilt 或条件、Maven 开闭区间、精确版本与快照', () => {
  expect(matchesModMinecraft('1.20.1', ['>=1.20 <1.21'])).toBe(true)
  expect(matchesModMinecraft('1.21.1', ['[1.20.1,1.21)'])).toBe(false)
  expect(matchesModMinecraft('1.20.1', ['[1.20.1]'])).toBe(true)
  expect(matchesModMinecraft('26.1', ['>=26.1'])).toBe(true)
  expect(matchesModMinecraft('26w01a', ['26w01a'])).toBe(true)
  expect(matchesModMinecraft('1.21.1', ['1.20.1', '~1.21.0'])).toBe(true)
})
it('成品元数据覆盖作者文字，选择满足范围的最新正式版', () => {
  const hints = { minecraft: ['1.21.1'], loaders: ['forge'] as const }
  expect(communityRuntime(artifact, { ...hints, loaders: [...hints.loaders] }, versions)).toEqual({
    minecraft: '1.20.6',
    loader: 'fabric'
  })
  expect(() => communityRuntime(artifact, undefined, versions, '1.21.1')).toThrow('要求不匹配')
  expect(() => communityRuntime(artifact, undefined, versions, '1.20.1', 'forge')).toThrow('要求不匹配')
})
it('作者范围标注匹配游戏目录，未提供版本时要求手动选择', () => {
  const unknown = { ...artifact, minecraftRequirements: undefined }
  expect(communityGames(unknown, { minecraft: ['1.20.x'], loaders: ['fabric'] }, versions)).toEqual([
    '1.20.6',
    '1.20.1'
  ])
  expect(() => communityRuntime(unknown, undefined, versions)).toThrow('请选择')
  expect(communityRuntime(unknown, undefined, versions, '1.20.1')).toEqual({
    minecraft: '1.20.1',
    loader: 'fabric'
  })
})
