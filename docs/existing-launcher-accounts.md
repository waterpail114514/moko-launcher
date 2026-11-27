# 已有启动器账号接入调研

初次核查日期为 2026-11-11。2026-11-12 已完成 PCL 同步。HMCL 保留格式调研，等待可用会话验收。

## 本机结果

| 来源 | 发现 | 实际验证 |
| --- | --- | --- |
| HMCL | `%APPDATA%/.hmcl/accounts.json` 有 1 个 `microsoft` 账号；该版本在记录内保存 `accessToken`、`refreshToken`、`notAfter`、`uuid`、`displayName` | 已在内存读取 Minecraft 会话；`notAfter` 为 2025-04-06，实际请求 `/minecraft/profile` 返回 401。需要在原 HMCL 中重新登录或刷新后再验收导入 |
| PCL 2.13.1.1 | `HKCU/Software/PCL` 有 `CacheMsV2Access`、`CacheMsV2Uuid`、`CacheMsV2Expires` 等加密缓存 | 用户进一步授权反编本机程序后，已按实际派生逻辑读取成功；官方档案接口 200，UUID 与缓存一致，游玩权限验证通过 |

调研阶段只读访问账号配置与注册表，并在内存中验证会话。HMCL 档案返回 401，PCL 档案返回 200 且通过官方游玩权限检查。正式接入后的加密存储与续期流程见下文。

## 上游格式与来源

- HMCL 源码核查提交 `411a4c86100c56c733eed74051f22bcfc14ef6be`，GPL-3.0-or-later WITH AdditionRef-HMCL。阅读 `Accounts.java`、`MicrosoftAccountFactory.java`、`MicrosoftAccount.java`、`MicrosoftSession.java`，继续追踪 `SettingsManager.java`、`AccountPrivateData.java`、`JsonSettingFile.java`、`ProtectedPayload.java`。本机旧版 `accounts.json` 的会话是明文字符串。当前主线已拆分账号元数据与私有凭据，私有文件使用受保护的载荷格式，兼容实现需要区分本机旧格式与新版存储。
- [HMCL MicrosoftSession](https://github.com/HMCL-dev/HMCL/blob/411a4c86100c56c733eed74051f22bcfc14ef6be/HMCLCore/src/main/java/org/jackhuang/hmcl/auth/microsoft/MicrosoftSession.java) 中 `toAuthInfo` 将 Minecraft 会话直接用于游戏启动；`MicrosoftAccount.logIn` 检查有效期并交给原服务续期。
- PCL 实际安装版本 2.13.1.1，对照同名标签 `0ce35fe7e5cb939500ef754ff177b082927374ad` 的 `Pages/PageSetup/Settings.vb`、`Modules/ModSecret.vb`。许可为《PCL 分发有限许可》，参考署名见 `pcl-reference.md`。设置定义把微软会话保存到当前用户注册表并标为加密；公开 `GetIdentify` 为占位实现，实际发行版设备识别派生细节仍需兼容验证。
- PCL 的 MeloongCore 子模块对应 `811438aa3c7c0437c7e60e85b516cc593dcf6cb1`，仅核对字符串哈希与设置格式。此轮没有向发行代码移植上游实现。

### HMCL 新旧版本的加密差异

本机旧版会话可以直接从 JSON 读取，没有应用层加密。当前上游主线的 `AccountPrivateData` 通过自定义 Gson Adapter 调用 `ProtectedPayload`，默认模式为 `hmcl-obfuscated-v1`：采用 ChaCha20-Poly1305、内置应用密钥与随机 nonce，再将 Base64 密文拆成带填充的分片。源码把它描述为可移植的弱保护；同时提供开发诊断用的 `plain` 模式。实现与常量在[上游 ProtectedPayload.java](https://github.com/HMCL-dev/HMCL/blob/411a4c86100c56c733eed74051f22bcfc14ef6be/HMCL/src/main/java/org/jackhuang/hmcl/setting/ProtectedPayload.java)。新格式可根据公开协议另行兼容，当前尚未实现和验收。

### PCL 公开源码的具体边界

已对照本机实际版本 2.13.1.1。`Settings.vb` 的 DES 设置封装是公开的，但参与密钥派生的 `Identify` 来自 `GetIdentify()`。同标签 [ModSecret.vb](https://github.com/Meloong-Git/PCL/blob/2.13.1.1/Plain%20Craft%20Launcher%202/Modules/ModSecret.vb) 第一行明确写明“由于包含加解密等安全信息，本文件中的部分代码已被删除”，`GetIdentify()` 只返回 `0000-0000-0000-0000`。仓库版本还使用独立的 `PCLDebug` 注册表位置。首轮单独照用公开 DES 封装的本机读取尝试没有通过，后续通过下述本机反编核对解决。

### 本机发行版反编与真实会话验证

用户明确授权反编 `F:/Minecraft/pcl_/PCL2.exe`。在隔离 `.local/pcl-decompile-2.13.1.1/` 中保存二进制副本，使用官方 NuGet 提供的 ILSpyCmd 11.2.0.10050 Windows x64 工具（MIT）定向反编 `ModSecret.GetIdentify` 与 `Settings.DesDecrypt`。原程序与副本 SHA-256 均为 `30eb93c62fc51ede0898648e67455478a3d5a4f279938ae65aec77b84cb9703f`；原程序保持一致。

真实设备识别逻辑组合 Windows 硬件配置标识与 PCL 注册表中的安装记录，再供现有设置解密封装使用。此前把注册表安装记录直接当成最终设备识别码，遗漏了这一步。使用只读、独立的兼容验证代码按实际逻辑派生后，当前 Minecraft 会话读取成功，`/minecraft/profile` 返回 HTTP 200，档案 UUID 与缓存匹配，`/entitlements/mcstore` 游玩权限通过。过程未读取刷新令牌。

定向反编输出保存在隔离分析目录。去除账号身份及令牌后的初次读取证据在 [pcl-session-read/result.json](verification/pcl-session-read/result.json)，正式接入的桌面验证见下文。

## PCL 同步用法

打开“游戏账号 → 从 PCL 同步”，确认显示的账号后点击“同步并使用”。Moko 校验正版档案 UUID 与游玩权限，按 UUID 合并账号，将当前 Minecraft 会话保存到系统加密凭据库。启动时读取同一 UUID 的新会话，PCL 切换其他账号时沿用已同步的有效会话。已过期或被拒绝的会话可在 PCL 登录后重新同步。

PCL 2.13.1.1 的 `CacheMsV2ProfileJson` 含当前档案的皮肤信息。确认页按 UUID 匹配缓存档案，读取 `Cache/Skin` 中对应官方材质地址的 PNG。同步时优先使用官方档案返回的当前皮肤，再按同样方式读取本机缓存，或下载官方 PNG。成功导入皮肤后，账号列表和侧栏随账号同步完成即显示皮肤头像。皮肤下载失败时保留已有皮肤，可在账号详情刷新。

`pclAccounts.ts` 是基于上述格式独立实现的只读适配，使用 Windows PowerShell 读取指定值并在主进程解码。Moko 只接入 Minecraft 会话，PCL 保留 OAuth 刷新职责。账号界面和本机 MCP 共用业务服务，返回账号摘要。上游版本和许可见上文。实测包括真实官方校验、系统加密存储、重复同步、重启后的启动参数和原始 PCL 记录一致性。[桌面实测](verification/pcl-accounts-desktop/result.json)

微软刷新令牌绑定用户与原应用，后续自动续期要单独设计：[Microsoft refresh tokens](https://learn.microsoft.com/en-us/entra/identity-platform/refresh-tokens)。当前候选方案依靠原启动器维持登录，Moko 的独立正版登录继续等待自有应用审核。
