import { expect, it } from 'vitest'
import { modTranslation, resourceTranslation, translatedResourceQuery } from '../src/shared/modNames'

it('MC百科模组名称支持上游标题、slug 和中文搜索，优先保留手工校订', () => {
  expect(modTranslation('worldedit')?.title).toBe('创世神')
  expect(modTranslation("Tinkers' Construct")?.title).toBe('匠魂')
  expect(translatedResourceQuery('创世神', 'mod')).toBe('WorldEdit')
  expect(modTranslation('jei')?.title).toBe('JEI 物品管理器')
})

it('整合包名称独立匹配；无中文名、跨类别及含糊关键词保留原文', () => {
  expect(resourceTranslation('modpack', 'rlcraft')?.title).toBe('超现实 x 虚拟生存')
  expect(translatedResourceQuery('格雷空岛', 'modpack')).toBe('Gregblock')
  expect(resourceTranslation('shader', 'rlcraft')).toBeUndefined()
  expect(resourceTranslation('resourcepack', 'Untranslated Project')).toBeUndefined()
  expect(translatedResourceQuery('Untranslated Project', 'shader')).toBe('Untranslated Project')
  expect(translatedResourceQuery('机械', 'mod')).toBe('机械')
})
