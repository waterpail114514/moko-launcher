# 实现与复用

## 进程与服务

Electron 主进程持有 `LauncherService`。React 页面经沙盒 preload 调用业务命令；本机 MCP 也调用相同的 `LauncherService.invoke`，共用输入校验、实例范围、进程状态和任务锁。

任务有结构化状态、进度、错误、取消和重试。实例内容修改互斥；下载器按目标文件排队，共享运行时安装使用跨进程文件锁。状态通过串行队列原子替换 JSON 文件；启动时把上次中断的任务标记为可重试。

## 数据与目录

默认数据目录为 Electron 用户数据目录下的 `data/`。设置页可直接打开；`MOKO_DATA_ROOT` 可在启动前指定其他目录。账号与游戏设置同应用目录分离，升级应用时保留用户数据。

```text
data/
  state.json              实例、账号摘要、设置、任务
  appearance-media/       启动器自定义背景的本地副本
  accounts.enc.json        系统加密的授权凭据
  modmind-account.sealed   旧版账号会话兼容记录，升级原生授权后移除
  modmind-native.sealed    安装密钥、PKCE 与设备令牌，系统 Vault 加密
  community-cache/        按账号和内容 SHA-256 隔离的作品成品缓存
  instances/<uuid>/game/  实例的存档、配置、模组与原生库
  instances/<uuid>/artwork/  实例封面、图标及缓存的项目图片
  runtime/                本项目管理的游戏本体、公共依赖与资源
  java/                   用户主动安装的 Java
  cache/                  小型在线目录缓存
  backups/<uuid>/          实例备份
  trash/                  已移除实例与内容
  pack-cache/              整合包下载
```

新接入本地游戏使用 `local.gamePath` 指向原内容目录，`resourceRoot` 指向已有游戏根目录；Moko 实例目录只保存接入记录、外观与原生库。启动、模组启停和安装直接使用原目录；路径不可用时停止写入，保留接入记录。复制实例会生成独立内容副本，旧版已复制的实例继续沿用既有数据。链接原目录的备份和恢复仅涉及存档与内容，恢复先安全备份、暂存和回滚。回收站永久删除只移除 Moko 自己保存的实例目录，本地原游戏保留。共享原内容目录的多个版本共用任务锁。

`localGame.ts` 是导入与启动共用的本地版本适配层。支持改名、Unicode 目录、合并版本与继承链，从 `clientVersion`、加载器参数及坐标、JAR 内版本信息读取真实游戏版本，单独解析客户端 JAR 路径后交给 XMCL 2.15.1。Java 与资源兼容判断使用真实游戏版本；启动保留原版本目录对应的客户端 JAR。PCL `VersionArgumentIndieV2` 优先决定内容目录，没有显式设置时按版本内内容目录识别隔离。该适配为本项目实现，PCL 源码未移植。

`launchPreparation.ts` 在启动前按版本元数据校验资源索引 SHA-1，优先使用已有的哈希命名索引，或选择 PCL 等启动器使用的公开 ID 索引；将对应命名方式交给 XMCL，不改写原索引。缺失或损坏时提示校验修复，避免进入缺少字体、图标与背景的游戏。Moko 管理的新实例首次启动仅在 `options.txt` 不存在时写入 `narrator:0` 与 `onboardAccessibility:false`，已有设置和本地原位游戏配置保留。

`localDiscovery.ts` 只读查询 `HKCU\Software\PCL` 的 `LaunchFolders`，合并持久化历史路径、用户默认 `.minecraft` 和程序所在目录。启动时后台检查可用性，候选路径经同一本地版本适配层验证、去重，缓存 30 秒。有效版本通过 `Instances.connectDiscovered` 批量创建原位接入记录，直接展示卡片。按原目录与版本去重，保留已有实例；回收站与 `dismissedLocalGames` 记录主动移除的版本，后续扫描不重复添加，用户可手动接回。已发现的失效目录仍保留，手动刷新和下次启动会重检。

桌面 QA 可同时指定 `MOKO_DATA_ROOT` 与 `MOKO_DISCOVERY_ROOTS`（绝对目录的 JSON 数组），隔离自动发现范围；普通运行沿用本机实际目录。

`artwork.ts` 是界面和 MCP 共用的图片保存服务。接受小于 12 MB 的 PNG / JPG / WebP，校验实际字节并转为居中裁切的 PNG：封面 1280 × 640，图标 256 × 256，文件名包含 SHA-256。Electron 44.7.2 的 nativeImage 处理 PNG / JPG，已有 Chromium 通过临时隐藏沙盒窗口处理 WebP，处理结束销毁窗口；没有新增图片解码依赖。`moko-art://instance/<uuid>/<hash>.png` 只读取已知实例和受限文件名，检查路径及目录链接。复制与回收站保留图片，重置封面和图标分别操作。

默认地形与草地方块由 `InstanceArtwork.tsx` 的本项目 SVG 绘制，离线可用。项目图片优先读取本地包内 `icon.png` / `instance.png` 或本地版本图标；Modrinth 安装及首次打开已有在线整合包详情时，按需获取项目元数据与允许的 CDN 图片并缓存。失败使用内置素材，用户自定义图片优先。

启动器外观采用 ModMind 的主题预设、配色推导和对比度计算，并映射到 Moko 的界面变量。设置按浅色与深色分别保存自定义底色和强调色。背景导入验证文件类型及大小，复制到 `appearance-media/`，设置只保存受限的文件引用。`moko-media://background/` 从当前已导入文件流式读取，支持视频 Range。窗口隐藏、视频暂停或系统开启减少动态效果时停止视频播放，读取失败时恢复主题底色。

界面动效由 `Motion.tsx` 与 `motion.css` 统一管理，复用 Electron 44.7.2 自带的 View Transitions、Web Animations 和 CSS。主内容切换 460 ms，弹窗入场 480 ms、退场 280 ms；连续导航采用最后一次选择，退出中的覆盖层设为 inert 并在结束后释放。尊重系统减少动态效果，无新增运行依赖，离线可用。复用比较与实际桌面验收见 [统一界面动效](verification/motion/README.md)。

全局选择控件由 `Select.tsx` 与 `select.css` 统一实现，沿用 React 18.3.1（MIT）和 Electron 44.7.2（MIT 与 Chromium 相关许可）的原生 Popover 顶层能力；组件采用本项目 AGPL-3.0-only 许可。选项声明和业务回调留在原页面，版本、加载器、实例、Java、账号、设置共用搜索、禁用、定位和键盘交互。已比较本机 ModMind 的 `ModelProviderSelect.tsx` 及其使用的 Radix Select 2.3.1：前者定位依赖父容器，后者会增加 Moko 当前未引入的运行依赖。本轮采用本项目实现，无上游代码移植，离线可用；弹窗中的浮层保留在对应 dialog 内，并通过顶层呈现避开裁切。来源比较与 Windows 桌面验证见 [下拉框验收](verification/selects/README.md)。

## 接入记录

| 来源 | 采用版本 | 许可证 | 采用范围 |
| --- | --- | --- | --- |
| ModMind | `89b6fdc6f377e0fd188a94a9d1424e91e1c0950c` | AGPL-3.0-only | 校验下载、断点恢复、目标排队、文件锁重试、镜像、代理、XMCL 任务恢复 |
| ModMind 外观 | `89b6fdc6f377e0fd188a94a9d1424e91e1c0950c` | AGPL-3.0-only | 主题推导、背景设置规范化及媒体 Range；复用版本在 Windows 桌面验证了浅深自定义、PNG、WebM、重启和移除 |
| ModMind 内置 CurseForge 应用密钥 | 同上，2026-11-11 接入 | AGPL-3.0-only | 仅主进程读取，界面与 MCP 无配置入口；官方及 MCIM 文件下载实测 |
| @xmcl/core | 2.15.1 | MIT | 版本解析、启动参数、原生库准备、Java 游戏进程 |
| @xmcl/installer | 6.1.2 | MIT | Minecraft、Fabric、Forge、NeoForge、Quilt 与 Mojang Java 安装 |
| @xmcl/task | 4.1.1 | MIT | 安装任务树及进度 |
| @xmcl/user | 4.4.2 | MIT | Xbox Live / XSTS / Minecraft 身份交换 |
| Electron | 44.7.2 | MIT 与 Chromium 相关许可 | 独立桌面窗口、系统加密、代理解析、文件对话框 |
| React | 18.3.1 | MIT | 页面 |
| Undici | 7.30.0 | MIT | 网络、代理与下载 |
| yauzl / yazl | 2.10.0 / 3.3.1 | MIT | 流式 ZIP 导入、备份与导出 |
| smol-toml | 1.9.1 | BSD-3-Clause | 本地 Forge / NeoForge 描述解析 |
| PCL | 参考提交见 pcl-reference.md | 自定义许可 | 页面交互与公开功能经验；本轮无代码移植 |

ModMind 文件来源和原文件 SHA-256 见 `reuse-source-files.json`。拷贝时保留来源头，业务上下文适配位于本项目 `downloadAdapter.ts` 与 `network.ts`。完整依赖锁在 `package-lock.json`，许可证和传递依赖通知由 `scripts/third-party-notices.mjs` 生成。

网络适配另外调整了显式 HTTP 错误处理：XMCL 清单请求保留 `throwOnError` 行为，OAuth 的 `authorization_pending` 等 HTTP 400 响应交回账号服务解析。桌面系统代理和纯 Node 默认连接使用同样的兼容规则，已用实际 HTTP 响应验证。

NeoForge 版本目录沿用 ModMind 2.0.0-preview.4（AGPL-3.0-only）的 Maven 入口。自动和镜像优先依次尝试 BMCLAPI、齐鲁工业大学镜像、ForgeCDN 和官方源，官方优先把官方源移到首位。1.20.1 过渡版查询旧坐标并跳过齐鲁镜像。网络失败、异常响应或镜像缺少匹配版本时切源，保留目录缓存供断网使用。

上游：[XMCL](https://github.com/Voxelum/minecraft-launcher-core-node)、[Undici](https://github.com/nodejs/undici)、[smol-toml](https://github.com/squirrelchat/smol-toml)。

## 离线与分发成本

启动及本地实例管理使用本地数据；目录仅在打开下载或资源页面后获取，并在失败时回退到已有缓存。Mod 元数据与图标从本地 JAR 读取，缓存有数量上限。Minecraft、Java、模组和整合包由具体安装操作下载，发行包内没有这些大型资源。

Electron 随包附带桌面运行时，体积与内存占用高于仅调用系统 .NET/WPF 的实现。使用它可直接复用 ModMind 的 TypeScript 服务和 XMCL；实际发行大小在验证记录中记录。

Windows 发行包仅保留简体、繁体与英文 Electron 语言资源。生产构建先清理固定的 `out/` 目录，拒绝清理被链接重定向的目录，避免重复发行旧页面资源。体积拆分和优化前后结果见 `verification/package-size/README.md`。

`JavaManager` 通过独立的 `javaDiscovery.ts` 收集系统、Minecraft 与 ModMind 运行时，解析真实路径和 Java 返回的 home，实际运行探测后供设置页、安装和启动共用。具体来源、限额、参考快照和实测见 `java-discovery.md`。

`memory.ts` 使用本机物理内存、游戏版本、启用模组与 Java 位数计算最大堆；`Game.memory` 为界面和 MCP 提供同一份只读预估，实际启动重新采样。全局默认自动，实例可跟随、自动或手动。旧数据迁移、堆参数优先级和来源比较见 [automatic-memory.md](automatic-memory.md)。

## 资源详情与前置树（2026-11-15）

`ResourceDetail.tsx` 在主内容区内提供右侧滑入的独立资源页面，搜索列表保留挂载和滚动位置。详情中的安装目标单独保存，版本与加载器默认继承搜索条件；前置页面使用可返回的导航栈，保留父页面的发布版本与滚动。版本列表和前置区域独立滚动，安装栏固定，支持减少动态效果。未匹配实例时保留浏览能力，匹配后才允许提交安装。

`resources.project` 与 `resources.plan` 经 `LauncherService.invoke` 同时服务界面和本机 MCP。`resourcePlan.ts` 解析选定发布版本的 Modrinth v2 `dependencies`，处理递归、循环、共享前置及精确版本约束；后续分支的固定版本会重新统一整张计划，两项显式固定版本冲突时返回问题。限制最多 50 个资源、500 条关系。只有 required 进入安装清单，optional、incompatible 和 embedded 保留为可跳转信息；检查受管理的不兼容资源。不同资源按各自类型进入 mods、resourcepacks 或 shaderpacks，重复文件名在写入前拦截。

`Content.plan` 结合目标实例做磁盘校验；依赖未固定版本时优先保留已管理的兼容版本。已安装且校验相同的文件复用，禁用前置与本地修改返回具体提示。`Content.install` 重新调用同一解析器，再使用已有 ModMind 校验下载与暂存 / 回滚流程。目录和小型元数据按需获取并缓存，打开详情只读取元数据，点击安装后才下载内容；取消信号同时传给元数据请求与文件下载。

复用比较：沿用本项目的 Content 事务及 ModMind 固定快照下载器；ModMind 的项目导入身份适配可作为参考，但没有复用为本页面的依赖服务。XMCL 6.1.2 继续负责游戏与加载器安装；资源树采用本项目 TypeScript 实现，无新增运行依赖和随包在线数据。PCL 仅参考详情筛选、版本分组与前置导航体验，具体快照、来源与许可见 [pcl-reference.md](pcl-reference.md)。Windows 源码与打包程序的验证范围见 [资源详情验收](verification/resource-details/README.md)。

## Markdown 正文（2026-11-16）

`Markdown.tsx` 为社区作品介绍、社区版本记录、资源中心完整介绍及发布版本更新说明提供统一排版。沿用本机 ModMind 已采用的 Marked 15.0.7（MIT），使用 DOMPurify 3.4.16（MPL-2.0 OR Apache-2.0）净化允许的 HTML，再规范化 HTTPS 图片、浏览器链接和正文内锚点。渲染端离线可用，所有样式引用现有主题变量；长表格和代码块拥有独立滚动范围。

资源中心默认打开介绍，版本与前置保留在独立页签，安装栏固定；从前置树进入的依赖继续直接显示版本。`Content.project` 保留上游 `body`，`ResourceVersion` 保留 `changelog`，沿用原有目录缓存、业务命令及 MCP 接口。模块比较、来源、固定版本与许可见 [Markdown 接入](markdown.md)，实际窗口记录见 [Markdown 验收](verification/markdown/README.md)。

## 按内容新建游戏（2026-11-17）

`installationRuntime.ts` 统一资源发布与社区成品的版本匹配。`Content.newPlan` 为资源选取 Minecraft / 加载器，将光影需要的 Iris 作为精确版本的 required 关系并入同一解析器和文件事务。社区 JAR 元数据保留 `minecraftRequirements`，优先于作者文字，界面与业务服务共用匹配函数。

`resources.install` 与 `modmind.works.install` 的 `newInstance=true` 在预检后创建独立实例，保存 `contentInstall` 任务身份。游戏、Java、加载器与内容完成后才标记就绪；重试与实例安装继续同一身份。社区账号切换传递中止信号，`resources.newPlan` 同时供界面与 MCP 使用。新增卡片、复用版本及实际验收见 [新建游戏](verification/new-instance/README.md)。

## MCP

默认关闭。启用后只监听 `127.0.0.1`，使用用户数据目录内生成的 Bearer token，设置页可复制连接配置。工具覆盖实例、安装、启动、内容、备份及任务管理。Windows 文件权限继承用户目录；配置中的 token 属于本机控制凭据。

## 当前外部依赖

### ModMind 账号与桶目录（2026-11-13）

`ModMindAccounts` 管理官网账号，`ModMindLoginWindow` 在隔离会话内打开 `/login`；登录窗口和主窗口共用 Moko 品牌图标。主进程读取官网 Cookie 并请求 `/api/auth/me`，渲染进程仅接收公开摘要。设备 Link 登记协议未用于账号登录。

`BucketTransport` 通过已有 Undici 7.30.0 上传加密请求，表单使用同一 Undici 的 FormData，避免 Node 全局 FormData 的 WebIDL 实现差异。公开数据从固定雨云地址读取，单次上限 2 MiB；上传票据核对桶、前缀、尺寸和有效期。`MultiplayerDirectory` 管理房间租约、离线回退与过期过滤。

维护端 `BucketDirectory` 和账号身份解析由本项目实现；复用 Node 内置 X25519、HKDF、AES-GCM、DNS 和 TCP。Minecraft Java 状态查询协议参考 XMCL 上游实现，未复制其代码。认领挑战绑定账号和实际入口，公开卡片解析复用界面与 MCP 的相同 schema。主进程、MCP 和维护端服务复用参数校验。

同日新增 `modmindLocalSession.ts` 只读适配 Windows ModMind v1 账号存储。客户端和目录端共用官网账号响应解析，支持已验证 Cookie 或官方设备 Bearer 身份；后者当前被官网返回 401，自动检测会静默回退网页登录，具体服务端约定见 [modmind-account-reuse.md](modmind-account-reuse.md)。该适配未增加运行依赖。

Paper / Spigot 插件由项目 Java 源编译为 Java 8 字节码，使用固定 Spigot API `1.20.1-R0.1-20230921.163938-66`（GPL-3.0）作编译接口，API 与其依赖不打入 JAR。编译依赖 SHA-256 为 `d8aa356781e32896e7d78490813975cac7ca8d99126adc41c2836c56c68b9c3e`，脚本 `build-claim-helper.mjs` 校验后使用。插件模板 4,416 B，模板 SHA-256 为 `041f960a386f945e049645801ccd5df2fbc98c89923a4c10c62cc18e3056bc97`；导出时写入当前短期认领信息，不含账号或桶凭据。已编译、解析并测试过期和属性注入；真实 Paper / Spigot 加载仍待实机验收。

Microsoft Client ID 已固定在账号服务中，设备代码请求、轮询和刷新共享同一常量，用户界面与 MCP 均不提供配置项。实际设备代码签发与等待授权已验证；完整正版登录仍需真实账号授权和 Minecraft 应用访问审核。CurseForge 使用内置应用密钥，官方 / MCIM 元数据与文件源按偏好回退；作者许可状态决定下载入口。MCIM 协议来源为 https://docs.mcimirror.top/ ，2026-11-11 验证，无新增依赖。本轮另按用户授权将相同镜像加入 ModMind 的共享请求与下载服务。

中文名索引只在主进程载入，表约 330 KB；渲染进程只接收命中条目。来源、数量、更新脚本与独立数据许可通知见 `resource-names.md`。启动器更新需要确定发行地址、签名和更新清单；ModMind 在线订阅与反馈需要发布端提供协议，当前提供本地 mrpack 与 HTTPS 作品链接入口。
