# PCL 参考记录

## 2026-11-15 资源详情与前置导航

继续使用作者主线快照 `93ede5d9e638c99fcec853a9ba1eecd91ceee7f5`，实际读取 [`PageDownloadCompDetail.xaml`](https://github.com/Meloong-Git/PCL/blob/93ede5d9e638c99fcec853a9ba1eecd91ceee7f5/Plain%20Craft%20Launcher%202/Pages/PageDownload/Resource/PageDownloadCompDetail.xaml) 与同目录的 [`.xaml.vb`](https://github.com/Meloong-Git/PCL/blob/93ede5d9e638c99fcec853a9ba1eecd91ceee7f5/Plain%20Craft%20Launcher%202/Pages/PageDownload/Resource/PageDownloadCompDetail.xaml.vb)。阅读范围包括页面简介和外部链接、继承 `TargetVersion` / `TargetLoaders`、按游戏版本和加载器整理发布列表、从前置进入另一资源详情。另核对主线 [#6498：前置资源应该按单个版本显示](https://github.com/Meloong-Git/PCL/issues/6498) 的问题描述，作为按实际发布版本展示依赖的产品参考。

Moko 采用独立右侧滑入页面，搜索列表保留位置；游戏版本 / 加载器继承当前筛选，选中具体发布后显示其必需依赖树。前置可逐层进入并返回，可选、不兼容和内含关系分别显示。安装预览与真实安装使用同一个 TypeScript 解析器，必需前置递归安装与共享去重；已经兼容且通过文件校验的前置复用。

PCL 源码仍按原记录的自定义许可处理，本轮仅参考交互；本项目独立编写页面、动效与资源树，无上游代码、UI 控件或素材移植，无新增运行依赖。Modrinth v2 是当前资源数据来源，接口按官方 [发布版本结构](https://docs.modrinth.com/api/operations/getversion/) 和 [项目元数据](https://docs.modrinth.com/api/operations/getproject/) 接入。完整验证见 [资源详情验收](verification/resource-details/README.md)。

用户明确要求参考 PCL 的功能、设计理念和模组页面。本轮核查日期：2026-11-10。参考仓库为作者维护的 [Meloong-Git/PCL](https://github.com/Meloong-Git/PCL)，当时 HEAD 为 `93ede5d9e638c99fcec853a9ba1eecd91ceee7f5`。PCL CE 属于另一个社区项目，本记录以 PCL 主线为准。

## 产品观察与采用

| 从 PCL 观察到的做法 | Moko 的实现 |
| --- | --- |
| 本地 Mod 以可读信息呈现，兼顾文件识别 | 读取 Fabric、Quilt、Forge、NeoForge 和旧 Forge 的本地描述，显示名称、版本、作者、说明、图标和原文件名 |
| 搜索名称、描述及版本，切换启用状态 | 本地搜索名称、描述、版本、作者、Mod ID 和文件名；全部 / 已启用 / 已禁用筛选 |
| 多选后集中操作，搜索结果可批量处理 | 全选当前结果、批量启用 / 禁用 / 移入回收目录；整批预检与失败恢复 |
| 从实例管理页进入匹配的下载目录 | 下载模组时保留当前实例、Minecraft 版本和加载器；资源包与光影使用对应分类 |
| 空页面提供可执行的下一步 | 本地目录、文件导入、在线下载均有实际入口 |
| 优化列表加载，减少操作后的整页刷新 | 描述解析限制并发，按路径、大小和修改时间缓存；单次修改后刷新内容区域 |

这里提炼的体验原则是 Moko 的产品判断：常见操作放近，默认参数替玩家省步骤，状态反馈清楚，进阶设置渐进展开。作者的具体取舍以其更新记录和功能讨论原文为准。

## 本轮阅读范围

- [2.6.4 更新记录](https://github.com/Meloong-Git/PCL/discussions/2291)：批量管理和搜索结果操作。
- [2.6.11 更新记录](https://github.com/Meloong-Git/PCL/discussions/2908)：可读元数据、搜索、选择反馈。
- [2.8.11 更新记录](https://github.com/Meloong-Git/PCL/discussions/5237)：从实例进入匹配版本与加载器的 Mod 下载。
- [2.12.0 更新记录](https://github.com/Meloong-Git/PCL/discussions/7858)：本地列表加载性能。
- `Pages/PageInstance/PageInstanceMod.xaml`：仅核查这一页面的按钮、筛选和操作区域。
- 根目录 `README.md`、`LICENCE`。

## 实现来源与署名

感谢龙腾猫跃及 PCL 贡献者提供可参考的产品经验。[作者与赞助入口](https://meloong.com/afd/a/LTCat)。Moko 为独立项目，启动与安装基于 XMCL，下载恢复复用 ModMind，页面与本地元数据处理在本项目实现。

PCL 仓库采用[自定义许可和使用指南](https://github.com/Meloong-Git/PCL/blob/main/LICENCE)。本轮没有移植 PCL 源码、UI 控件、图标、中文名称数据库或分析规则。今后若要引入代码，逐项核查对应版本和授权条件，写入复用记录。

## 2026-11-11 游戏目录发现实现核查

核查作者主线当前提交 `93ede5d9e638c99fcec853a9ba1eecd91ceee7f5`，与前次参考相同。阅读并追踪以下调用，作为自动发现功能的调研记录：

- [ModMinecraft.vb 的 McFolderListLoadSub，57–140 行](https://github.com/Meloong-Git/PCL/blob/93ede5d9e638c99fcec853a9ba1eecd91ceee7f5/Plain%20Craft%20Launcher%202/Modules/Minecraft/ModMinecraft.vb#L57)：检查启动器自身目录及一级子目录，再检查 `%APPDATA%\.minecraft\versions`，合并 `LaunchFolders` 自定义目录记录并按实际路径处理重复项；没有候选时创建启动器旁的 `.minecraft\versions`。
- [Settings.vb，88–89 行](https://github.com/Meloong-Git/PCL/blob/93ede5d9e638c99fcec853a9ba1eecd91ceee7f5/Plain%20Craft%20Launcher%202/Pages/PageSetup/Settings.vb#L88)：`LaunchFolders` 明确使用 Registry 存储，`LaunchFolderSelect` 使用普通 INI 存储。Save / Get 在 263–265、333–334 行读写 `HKEY_CURRENT_USER\Software\{RegFolder}`。
- [PageSelectLeft.xaml.vb 的 AddFolder，171–222 行](https://github.com/Meloong-Git/PCL/blob/93ede5d9e638c99fcec853a9ba1eecd91ceee7f5/Plain%20Craft%20Launcher%202/Pages/PageSelectLeft.xaml.vb#L171)：用户手动选目录后检查权限和含 versions 的子目录，去重，将 `名称>路径` 用 `|` 拼接后保存到 `LaunchFolders`。

本机只读查询 `HKCU\Software\PCL` 的 `LaunchFolders`，实际内容为 `pcl_>F:\Minecraft\pcl_\.minecraft\`，该路径及 versions 目录均存在。因此 Moko 可直接将该记录作为 PCL 来源的候选路径，再调用现有本地版本服务核验。来源表述宜为“PCL 已记录 / 管理过”，对应可观察到的记录。

另外，`McFolderLauncherProfilesJsonCreate` 会在游戏根目录缺少 `launcher_profiles.json` 时自行创建含 PCL profile 的文件。后续来源识别需结合文件内容、专属配置与目录记录。此轮为源码阅读与注册表只读核查，未移植上游代码。

## 后续对照项

2026-11-11 补充对照上述固定提交的 `Pages/PageDownload/Resource/PageDownloadMod.xaml`：参考按游戏版本、加载器与内容分类逐步筛选的体验。Moko 在独立实现中增加左侧筛选区、目标实例跟随、排序、清空与分页，筛选参数直接调用 Modrinth v2 搜索接口。来源：[PCL Mod 下载页](https://github.com/Meloong-Git/PCL/blob/93ede5d9e638c99fcec853a9ba1eecd91ceee7f5/Plain%20Craft%20Launcher%202/Pages/PageDownload/Resource/PageDownloadMod.xaml)、[Modrinth 搜索文档](https://docs.modrinth.com/api/operations/searchprojects/)。Modrinth 分类标签于同日通过 `/v2/tag/category` 核查。

常用模组中文名与简短介绍在 `src/shared/modNames.ts` 独立编写，当前 47 条，使用本项目许可维护。英文原名保留显示，中文别名可检索，本地 JAR 用 Mod ID 或名称匹配。该表为本项目编辑内容，未引入 PCL 或第三方中文数据库；后续按反馈扩充并修订社区常用译名。

- 扩充本项目中文名表并记录修订。
- 本地安装内容与远端项目的识别、依赖展示和更新提示。
- 常见启动失败的可执行提示、启动前检查。
- 大型整合包下的列表响应、取消与恢复体验。

后续条目按可运行版本验证，避免把待实现能力写成当前功能。

## 2026-11-14 自动内存与配置核查

在同一固定提交中补充阅读全局启动、实例设置、系统和外观配置页，以及自动内存入口 `PageSetupLaunch.xaml.vb/GetRam`。参考其自动 / 手动体验与输入因素；Moko 使用 Node 物理内存信息、游戏版本与本地已启用模组独立实现预算策略，继续使用 XMCL 生成参数，未移植 PCL 算法或控件。完整来源、复用比较、迁移规则和配置差距见 [自动内存与配置核查](automatic-memory.md)。
