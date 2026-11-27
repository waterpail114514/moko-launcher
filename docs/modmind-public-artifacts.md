# 公开平台上的 ModMind 作品线索

核查日期：2026-11-12。本次查询公开网页、Modrinth / CurseForge API 和作者公开源码；未改动产品代码或 ModMind 项目。

## CurseForge：已找到公开来源记录的三个作品

| 作品 | 平台身份 | ModMind 来源记录 |
| --- | --- | --- |
| [Mysterious Spells](https://www.curseforge.com/minecraft/mc-mods/mysterious-spells) | CF `1740876`，作者 `lil_pr1nc3` | [MC 百科条目](https://www.mcmod.cn/class/31985.html)将 ModMind 列为“程序”，并列出对应 CF 链接；CF 官方 API 返回相同作品及作者 |
| [Ws Effect Lib](https://www.curseforge.com/minecraft/mc-mods/ws-effect-lib) | CF `1674412`，作者 `lil_pr1nc3` | [MC 百科条目](https://www.mcmod.cn/class/31957.html)将 ModMind 列为“程序”，并列出对应 CF 链接；CF 官方 API 返回相同作品及作者 |
| [[FRB] Floral Rite Bloom Curios / 花仪绽放](https://www.curseforge.com/minecraft/mc-mods/frb-floral-rite-bloom-curios) | CF `1749651`，作者 `koizumi_momo` | [作者源码 README](https://github.com/koizumimomo/floral-rite-bloom-curios/blob/main/README.md)保留使用 ModMind 创建项目的说明；仓库模组描述中的作者、中文名称和项目命名与 CF 作者及产物相符 |

首次查找时，前两项依据公开署名关联，第三项依据作者公开源码关联。CF 的三个项目描述中都未检索到 `ModMind`。随后按用户要求从官网公开下载入口获取三个 JAR，并完成包内标识检查，见下节。

下载量以本次官方 API 返回值记录：Mysterious Spells 10,341，Ws Effect Lib 11,953，Floral Rite Bloom Curios 492。数字随平台统计更新。

## 三个 JAR 的实际标识

同日下载官方最新文件并校验 SHA-1：

- `mysterious_spells-1.42.jar`：`META-INF/mods.toml` 保留 `MODMIND ADDON RELATIONSHIPS START` / `END` 注释，对应 ModMind 的附属依赖管理逻辑。
- `ws_effect_lib-1.61.jar`：保留 `Created with ModMind` 描述、自身 `dev/modmind/ws_effect_lib/ModMindEntry.class` 及依赖管理注释。
- `floral_rite_bloom_curios-1.1.11-hotfix.jar`：文件名、类常量池和资源中未检索到 ModMind / ModTool 标识；自身类路径为 `cn/blockforge/generated/`。

现有包内规则可以识别前两个文件。Mysterious Spells 常量池中的 ModMind 类名来自它依赖的 Ws Effect Lib，需与自身描述中的工具标记分别记录。

具体位置、检查范围、哈希和自动识别建议见[三包检查记录](verification/modmind-marker-inspection/README.md)。本次没有改动产品识别逻辑。

## Modrinth：查询与有限抽样

- `ModMind`、`Created with ModMind`、`dev.modmind` 三个关键词在 MR 和 CF 的直接项目搜索中均返回零个结果。由此可见，项目标题与介绍中的工具名称并未覆盖上述已关联的 CF 作品。
- 查询 MR 最近发布及中文 / AI 关键词、带 Java 模组加载器标签的作品，汇总 422 个候选。
- 最初尝试读取 ZIP 尾部以检索类路径，该请求方式返回 HTTP 501，未完成文件检查；这部分记录不计入有效检查数量。
- 随后实际下载并检查其中 **128 个小型 JAR**，总计 **3,857,181 字节**。每个文件校验 MR 提供的 SHA-1，仅解析 ZIP 条目名和加载器描述文件，未执行 JAR。抽样中未命中 `dev/modmind/`、`ModMindEntry`、ModMind 文件名或描述标识。
- [Auto Music](https://modrinth.com/mod/auto-music) 的功能、版本和名称与 MC 百科中列有 ModMind 的[自定义战斗音乐](https://www.mcmod.cn/class/29729.html)相近，作为单独候选记录。检查 MR 上的 Forge 1.20.1、Fabric 1.21.1 和 Fabric 26.1.2 三个产物，均未检索到 ModMind 标识；尚需作者或明确的跨平台链接核对对应关系。

本轮范围是公开来源查找与有限文件抽样，未枚举两平台全部作品和历史发行文件。

## 对 Moko 的意义

可以先维护有公开来源记录的作品目录，按 CF / MR 项目 ID 关联安装入口，并保存具体来源证据。文件中保留的工具标识适合辅助发现候选；正式作品归属沿作者说明、源码和发布页核对。

后续新产物携带现有 `projectId`、发行版本及平台项目身份，可以直接连接作品展示、更新与反馈。作者可编辑的描述和 Java 包名沿用为兼容线索。

原始公开查询结果、抽样脚本与文件检查记录在本机 `.local/modmind-public-discovery/`；未把 JAR 或完整第三方描述复制进项目文档。
