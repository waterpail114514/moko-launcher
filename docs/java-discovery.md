# Java 自动检测

2026-11-12，本机 Windows 11 x64 验证。

## 来源与探测

打开「Java 运行环境」或实例设置时，启动器按需检测本机 Java，同一次运行内复用结果。直接安装或启动游戏也会自动匹配，指定 Java 路径时只探测该程序。「重新检测」会重新扫描。

这些入口共用 `JavaManager`。扫描读取已保存路径、`JAVA_HOME` / `JDK_HOME`、PATH 中的每个 Java、Moko 管理目录、本机 Minecraft 目录下的 `runtime`，以及 ModMind 的游戏运行时和构建 JDK。

Windows 补充各盘 `Program Files` / `Program Files (x86)` 下的常见厂商目录、用户 `.jdks`，以及 HKLM / HKCU 的 Java 安装信息，覆盖 32 / 64 位注册表视图。扫描常见安装目录，不递归遍历整个磁盘；Minecraft 目录使用本机发现历史和原位接入记录。

候选接受 Java 根目录、bin 目录、java.exe 和 javaw.exe。先解析真实路径，再以 `-XshowSettings:properties -version` 实际执行校验，用返回的 `java.home` 解析 PATH 转发程序。Windows 路径按大小写无关规则去重，独立安装分别保留。JRE 可用于游戏，不要求存在 javac。

目录搜索最多 1,600 个目录、256 个候选，来源各自设置深度限制；探测并发为 4，单项超时 6 秒。链接循环、失效路径及注册表读取失败不会阻止其他来源。并发扫描合并，重新检测会重新检查文件；扫描不删除用户保存的路径。

## 参考与复用

参考 ModMind 本地工作区 `src/main/buildRuntime.ts` 的 `detectInstalledJavaHomes`、`commonRootJavaHomeCandidates`、`discoverJavaHomesFromPath` 和 `probeJavaHome`：

- HEAD：`89b6fdc6f377e0fd188a94a9d1424e91e1c0950c`。
- 读取时文件 SHA-256：`d92b9acac377bc266742de11c9de756f2d37f91d49b8451396b9239abab34330`。
- 许可证：AGPL-3.0-only，与本项目一致。
- 采用路径归一、实际执行探测、真实路径去重的方案；扫描模块为 Moko 独立实现，未引入 ModMind 的 Electron / Gradle 构建依赖，没有新增软件包。

## 实测

旧版隔离扫描仅返回 PATH 默认的 `java`（22.0.2）。新版打包程序识别到 10 套真实 Java：截图中的 4 套 `.minecraft/runtime` 和 D 盘 2 套安装全部出现，另识别 ModMind 的 4 套运行时 / JDK。一次扫描约 2.4 秒，设置页重复检测后列表正常，无重复路径及渲染错误，6 个原始 java.exe 的 SHA-256 保持不变。

真实 `JavaManager.resolve` 检查：1.16.5 选择 Java 8、1.20.1 选择 Java 17、1.21.1 选择 Java 21、26.3 选择 Java 25。本轮验证覆盖扫描、设置展示与运行时选择；完整游戏窗口启动沿用此前独立验证记录。

`tests/java-discovery.test.ts` 覆盖多个 PATH、中文 / 空格 / 带引号路径、官方嵌套布局、其他盘安装布局、迁移后的 AppData、链接去重及循环、失效目录、探测失败、注册表失败、并发扫描与按游戏版本选择。全项目 62 项测试通过。桌面前后结果与截图在 `verification/java-discovery/`。
