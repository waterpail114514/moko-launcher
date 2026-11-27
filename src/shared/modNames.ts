// Moko's independently curated display names and short descriptions.
// Slugs identify projects; original upstream titles remain available in the UI.
import sourceNames from './data/mcmod-names.json'
export const modNames = [
  ['sodium', '钠', 'Sodium', '优化客户端渲染，改善帧率。', 'sodium'],
  ['lithium', '锂', 'Lithium', '优化游戏逻辑与刻运算。', 'lithium'],
  ['iris', 'Iris 光影', 'Iris Shaders', '为兼容版本提供光影加载支持。', 'iris'],
  ['indium', '铟', 'Indium', '补充特定 Sodium 版本的 Fabric 渲染兼容。', 'indium'],
  ['ferrite-core', '铁氧体磁芯', 'FerriteCore', '减少部分游戏数据的内存占用。', 'ferritecore'],
  ['modernfix', '现代化修复', 'ModernFix', '提供加载、内存和兼容性方面的修复。', 'modernfix'],
  ['entityculling', '实体渲染剔除', 'Entity Culling', '跳过被遮挡实体的渲染。', 'entityculling'],
  ['immediatelyfast', '即时优化', 'ImmediatelyFast', '优化部分即时渲染路径。', 'immediatelyfast'],
  ['moreculling', '更多渲染剔除', 'More Culling', '减少不可见面的渲染。', 'moreculling'],
  ['dynamic-fps', '动态帧率', 'Dynamic FPS', '在后台或闲置时调整游戏帧率。', 'dynamic_fps'],
  ['jei', 'JEI 物品管理器', 'Just Enough Items', '查询物品、配方和用途。', 'jei'],
  ['rei', 'REI 物品管理器', 'Roughly Enough Items', '查询物品与配方。', 'roughlyenoughitems'],
  ['emi', 'EMI 物品管理器', 'EMI', '浏览配方并规划合成材料。', 'emi'],
  ['appleskin', '苹果皮', 'AppleSkin', '显示食物与饱食度信息。', 'appleskin'],
  ['jade', '玉', 'Jade', '显示指向的方块与实体信息。', 'jade'],
  ['wthit', '这是什么', 'WTHIT', '查看指向的方块和实体信息。', 'wthit'],
  ['the-one-probe', '探测器', 'The One Probe', '查看方块和机器的详细信息。', 'theoneprobe'],
  ['mouse-tweaks', '鼠标手势', 'Mouse Tweaks', '改善背包中的鼠标整理操作。', 'mousetweaks'],
  [
    'inventory-profiles-next',
    '背包整理',
    'Inventory Profiles Next',
    '整理背包并保存物品布局。',
    'inventoryprofilesnext'
  ],
  ['controlling', '按键冲突显示', 'Controlling', '查找按键绑定与冲突。', 'controlling'],
  ['cloth-config', '布料配置', 'Cloth Config', '为模组提供配置界面。', 'cloth-config,cloth_config'],
  ['modmenu', '模组菜单', 'Mod Menu', '浏览已安装模组与配置入口。', 'modmenu'],
  [
    'architectury-api',
    'Architectury 架构 API',
    'Architectury API',
    '为跨加载器模组提供公共接口。',
    'architectury'
  ],
  ['curios', 'Curios 饰品栏', 'Curios API', '提供额外装备槽和饰品接口。', 'curios'],
  ['trinkets', 'Trinkets 饰品栏', 'Trinkets', '为饰品提供装备槽与接口。', 'trinkets'],
  ['geckolib', 'GeckoLib 动画库', 'GeckoLib', '为模组提供模型动画支持。', 'geckolib,geckolib3'],
  ['create', '机械动力', 'Create', '用机械传动与装置搭建自动化设施。', 'create'],
  ['waystones', '传送石碑', 'Waystones', '建立和使用传送石碑。', 'waystones'],
  ['xaeros-minimap', 'Xaero 的小地图', 'Xaero’s Minimap', '在游戏中查看小地图与路标。', 'xaerominimap'],
  ['xaeros-world-map', 'Xaero 的世界地图', 'Xaero’s World Map', '记录探索过的世界地图。', 'xaeroworldmap'],
  ['journeymap', '旅行地图', 'JourneyMap', '记录地图并管理路标。', 'journeymap'],
  ['ftb-quests', 'FTB 任务', 'FTB Quests', '为整合包制作任务与进度引导。', 'ftbquests'],
  ['ftb-teams', 'FTB 队伍', 'FTB Teams', '提供玩家队伍与协作基础。', 'ftbteams'],
  ['ftb-library', 'FTB 库', 'FTB Library', '为 FTB 系列模组提供基础支持。', 'ftblibrary'],
  ['patchouli', '帕秋莉手册', 'Patchouli', '在游戏中提供内容手册。', 'patchouli'],
  [
    'sophisticated-backpacks',
    '精妙背包',
    'Sophisticated Backpacks',
    '提供可扩展和升级的背包。',
    'sophisticatedbackpacks'
  ],
  [
    'sophisticated-core',
    '精妙核心',
    'Sophisticated Core',
    '为精妙系列模组提供基础支持。',
    'sophisticatedcore'
  ],
  ['ae2', '应用能源 2', 'Applied Energistics 2', '搭建物品存储网络与自动化系统。', 'ae2,appliedenergistics2'],
  ['mekanism', '通用机械', 'Mekanism', '提供工业机器、能源与自动化内容。', 'mekanism'],
  ['terrablender', '地形混合器', 'TerraBlender', '为生物群系与世界生成提供兼容支持。', 'terrablender'],
  ['biomes-o-plenty', '超多生物群系', 'Biomes O’ Plenty', '增加生物群系、植物和地形内容。', 'biomesoplenty'],
  ['farmers-delight', '农夫乐事', 'Farmer’s Delight', '扩展烹饪、食物和农业玩法。', 'farmersdelight'],
  ['botania', '植物魔法', 'Botania', '围绕花卉与魔力构建装置。', 'botania'],
  ['twilightforest', '暮色森林', 'The Twilight Forest', '探索新的维度、结构与首领。', 'twilightforest'],
  ['cloth-api', 'Cloth API', 'Cloth API', '提供模组公共接口。', 'cloth'],
  ['fabric-api', 'Fabric API', 'Fabric API', '为 Fabric 模组提供公共接口。', 'fabric-api'],
  [
    'fabric-language-kotlin',
    'Fabric Kotlin 语言支持',
    'Fabric Language Kotlin',
    '为使用 Kotlin 的 Fabric 模组提供支持。',
    'fabric-language-kotlin'
  ]
] as const

const normalize = (value: string) => value.toLowerCase().replace(/[\s’'_:.,!&()\[\]‐–—-]/g, '')
type Translation = { slug: string; title: string; original: string; description?: string; source?: string }
const index = new Map<string, Translation | null>()
for (const [kind, id, chinese, english, abbreviation] of sourceNames) {
  if (typeof chinese !== 'string' || typeof english !== 'string' || !english.trim()) continue
  const entry: Translation = {
    slug: String(id),
    title: chinese,
    original: english,
    source: `https://www.mcmod.cn/${kind === 'modpack' ? 'modpack' : 'class'}/${id}.html`
  }
  for (const identity of [english, chinese, String(abbreviation).length >= 3 ? String(abbreviation) : '']) {
    if (!identity) continue
    const key = kind + ':' + normalize(identity),
      previous = index.get(key)
    // Keep ambiguous aliases untranslated rather than assigning another project's name.
    index.set(key, previous === undefined || previous?.title === chinese ? entry : null)
  }
}
export function resourceTranslation(
  kind: string,
  ...identities: (string | undefined)[]
): Translation | undefined {
  const values = identities.filter((value): value is string => !!value).map(normalize)
  const row =
    kind === 'mod' &&
    modNames.find(([slug, chinese, english, , ids]) =>
      [slug, chinese, english, ...ids.split(',')].some((value) => values.includes(normalize(value)))
    )
  if (row) return { slug: row[0], title: row[1], original: row[2], description: row[3] }
  for (const value of values) {
    const translated = index.get(kind + ':' + value)
    if (translated) return translated
  }
  return undefined
}
export const modTranslation = (...identities: (string | undefined)[]) =>
  resourceTranslation('mod', ...identities)
export function translatedResourceQuery(query: string, kind = 'mod'): string {
  const direct = resourceTranslation(kind, query)
  if (direct) return direct.original.replace(/’/g, "'")
  if (/[\u3400-\u9fff]/.test(query) && query.trim().length >= 2) {
    const matches = new Set<string>()
    if (kind === 'mod') for (const row of modNames) if (row[1].includes(query.trim())) matches.add(row[2])
    for (const row of sourceNames)
      if (
        row[0] === kind &&
        typeof row[2] === 'string' &&
        row[2].includes(query.trim()) &&
        typeof row[3] === 'string' &&
        row[3]
      )
        matches.add(row[3])
    if (matches.size === 1) return [...matches][0].replace(/’/g, "'")
  }
  return query
}
export const translatedModQuery = (query: string) => translatedResourceQuery(query, 'mod')
