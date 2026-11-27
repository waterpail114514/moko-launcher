import { expect, it } from 'vitest'
import {
  inferCommunityCompatibility as infer,
  matchesCommunityMinecraft as matches,
  matchesCommunityHints
} from '../src/shared/communityCompatibility'

it.each([
  ['1.20.1forge\n元素伤害与词条。', ['1.20.1'], ['forge']],
  ['面向 Minecraft 1.20.1 Forge 的生存模组。', ['1.20.1'], ['forge']],
  ['Cubic Racers 的1.21.1neoforge移植版', ['1.21.1'], ['neoforge']],
  ['安装 Minecraft `1.20.1` 与对应 Forge（`47.3.0` 或更高）', ['1.20.1'], ['forge']],
  ['适用于 １．２０．１，Forge 版', ['1.20.1'], ['forge']],
  ['支持 MC 1.20.1 / 1.20.4 Fabric', ['1.20.1', '1.20.4'], ['fabric']],
  ['支持 Minecraft 1.20.1–1.20.6、1.21.1 Quilt', ['1.20.1–1.20.6', '1.21.1'], ['quilt']],
  ['适用版本: 1.20.* Forge', ['1.20.x'], ['forge']],
  ['MC 1.21.x Fabric / Quilt', ['1.21.x'], ['fabric', 'quilt']],
  ['Minecraft 1.20.1及以上 Fabric', ['>=1.20.1'], ['fabric']],
  ['Minecraft >=1.20.1 Fabric', ['>=1.20.1'], ['fabric']],
  ['支持 Minecraft 1.20.1 Forge，不支持 1.21.1', ['1.20.1'], ['forge']],
  ['计划适配 1.21.1 NeoForge，目前支持 Minecraft 1.20.1 Forge', ['1.20.1'], ['forge']],
  ['Minecraft 26.3 Fabric', ['26.3'], ['fabric']],
  ['MC 24w14a Fabric', ['24w14a'], ['fabric']],
  ['这是一个客户端 Fabric 模组。', [], ['fabric']]
])('识别作者写法 %s', (description, minecraft, loaders) => {
  expect(infer({ description })).toEqual({ minecraft, loaders })
})

it('区分作品版本、加载器版本、链接、未来适配和游戏版本', () => {
  expect(
    infer({ name: 'Mod v1.3.0', summary: '模组版本 1.53.2，Java 21。', fileName: 'demo-1.3.0.zip' })
  ).toBeUndefined()
  expect(
    infer({ description: 'https://example.test/1.20.1/forge\n计划适配 1.21.1 NeoForge' })
  ).toBeUndefined()
  expect(infer({ description: 'Forge 47.3.0，NeoForge 21.1.210' })?.minecraft ?? []).toEqual([])
  expect(infer({ description: '前置为 Fabric API' })).toBeUndefined()
  expect(infer({ fileName: 'demo-1.3.0-fabric-1.21.1.zip' })).toEqual({
    minecraft: ['1.21.1'],
    loaders: ['fabric']
  })
  expect(infer({ fileName: 'cubicracers-1.5.1-neoforge-1.21.1.zip' })).toEqual({
    minecraft: ['1.21.1'],
    loaders: ['neoforge']
  })
  expect(infer({ description: 'Minecraft 1.20.1 Forge', fileName: 'demo-fabric-1.21.1.zip' })).toEqual({
    minecraft: ['1.20.1'],
    loaders: ['forge']
  })
})

it('匹配精确版本、版本范围、通配符与多个版本；未识别时保留人工选择', () => {
  expect(matches('1.20.1', ['1.20.1'])).toBe(true)
  expect(matches('1.20.4', ['1.20.1'])).toBe(false)
  expect(matches('1.20.4', ['1.20.1–1.20.6'])).toBe(true)
  expect(matches('1.21', ['1.20.1–1.20.6'])).toBe(false)
  expect(matches('1.20', ['1.20.x'])).toBe(true)
  expect(matches('1.20.6', ['1.20.x'])).toBe(true)
  expect(matches('1.21.1', ['>=1.20.1'])).toBe(true)
  expect(matches('1.19.4', ['>=1.20.1'])).toBe(false)
  expect(matches('26.3', ['26.3'])).toBe(true)
  expect(matches('26.3-snapshot-1', ['26.3'])).toBe(false)
  expect(matches('24w14a', ['24w14a'])).toBe(true)
  expect(matches('1.20.4', [])).toBe(true)
  expect(
    matchesCommunityHints(
      { minecraft: '1.21.1', loader: 'neoforge' },
      { minecraft: ['1.21.1'], loaders: ['neoforge'] }
    )
  ).toBe(true)
  expect(
    matchesCommunityHints(
      { minecraft: '1.21.1', loader: 'forge' },
      { minecraft: ['1.21.1'], loaders: ['neoforge'] }
    )
  ).toBe(false)
})
