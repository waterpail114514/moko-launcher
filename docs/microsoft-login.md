# Microsoft 正版登录接入

Client ID 是微软为 **Moko Launcher 这个应用**分配的公开编号。项目注册一次，固定在主进程的账号服务中；玩家点击登录并授权自己的 Microsoft 账号即可。

应用注册与本项目使用的 OAuth 授权流程可以免费接入。需要持有 Microsoft / Azure 账号和可创建应用的 Entra 租户。无需购买服务器，也无需给桌面程序配置 Client Secret。

## 个人账号首次进入 Entra

先确认账号已有自己的 Entra 目录。微软当前的应用注册文档列出的前置条件包括有效的 Azure 订阅、租户和应用开发权限；个人 Microsoft 账号直接登录 Entra 时，可能进入 `Microsoft Services` 目录，随后提示“所选的用户帐户在租户中不存在”。

- **从未开通过 Azure**：打开 [Azure 账户页面](https://azure.microsoft.com/en-us/pricing/purchase-options/azure-account)，选择 **Try Azure for free / 免费试用**，用项目持有者的 Microsoft 账号完成开通。微软会同时生成自己的租户，并赋予创建者全局管理员权限。
- **已有 Azure 目录**：使用原开通账号登录 [Azure 门户](https://portal.azure.com/)，在“目录和订阅”中切换到自己的目录，例如 `Default Directory`，再进入应用注册。

免费账户开通需要手机号和符合要求的信用卡或借记卡验证，可能产生临时 1 美元或等值预授权，验证后撤销。保留免费账户选项；转为按量付费需要账户持有者主动选择。免费 Azure 试用额度有效期为 30 天，期限结束后的云资源使用规则见开通页面。本项目的桌面登录流程无需创建虚拟机或其他收费云资源。

官方说明：[个人账号登录 Microsoft Services 的报错及解决办法](https://learn.microsoft.com/en-us/troubleshoot/entra/entra-id/app-integration/error-code-aadsts50020-user-account-identity-provider-does-not-exist#cause-1users-log-in-to-microsoft-entra-admin-center-by-using-personal-microsoft-accounts)、[应用注册前置条件](https://learn.microsoft.com/en-us/entra/identity-platform/quickstart-register-app)、[Azure 免费账户与身份验证](https://azure.microsoft.com/en-us/pricing/purchase-options/azure-account)。核对日期：2026-11-10。

## 注册与配置

1. 登录 [Microsoft Entra 管理中心](https://entra.microsoft.com/)，打开“应用注册 → 新注册”。名称填 `Moko Launcher`。
2. 账号类型选择支持 **个人 Microsoft 账号**的选项。游戏账号属于这个范围。
3. 注册后复制“应用程序（客户端）ID”。这是公开的 UUID，可以发给开发者和写入客户端配置。
4. 在“身份验证”的高级设置中启用 **允许公共客户端流**，供设备代码登录使用。本项目请求 `XboxLive.signin offline_access`。当前预览界面入口名为 `Authentication (Preview)`；也可打开左侧“清单”，将 `isFallbackPublicClient` 设为 `true` 并保存。旧版 Azure AD Graph 清单对应字段为 `allowPublicClient`。
5. 本项目的 Client ID 固定在 `src/main/accounts.ts` 中，设备代码请求、令牌轮询和刷新共用该常量。界面、用户设置和 MCP 均不提供 Client ID 配置项；启动时清理旧版本保存在设置中的字段。
6. 提交 [Minecraft 应用 ID 审核](https://aka.ms/mce-reviewappid)，提供项目名称、Client ID、项目地址和用途。Minecraft Services 对应用另有访问审核；遇到 `Invalid app registration` 时检查该项。

注册时界面以微软当时显示的选项为准。Entra 租户创建、账号验证和 Minecraft 应用审核需要项目持有者操作；审核时长随平台处理进度记录。

## 当前实现

- 点击登录后，主进程等待系统剪贴板写入完成，再打开 Microsoft 验证网页；启动器显示验证码、复制状态、等待状态与取消操作。验证码本身可点击重新复制，也可重开网页；浏览器或剪贴板失败分别提示并提供重试。
- Microsoft → Xbox Live → XSTS → Minecraft Services → Java 档案与游玩权限。
- Windows 凭据使用 Electron `safeStorage` 加密落盘，刷新令牌留在主进程。
- Moko 自有 Client ID 的完整登录流程等待 Minecraft 应用访问审核。Windows 也可同步 PCL 当前正版会话，已通过真实档案和游玩权限验证。[PCL 同步](existing-launcher-accounts.md)

## 本项目注册资料

可直接用于应用注册的内容：

| 字段 | 填写内容 |
| --- | --- |
| 应用名称 | Moko Launcher |
| 应用程序（客户端）ID | `2d784a5f-7e17-465b-86d4-27057bfbab8d` |
| 支持的账号类型 | 个人 Microsoft 账号 |
| 应用类型 | 桌面应用 / 公共客户端 |
| 允许公共客户端流 | 是，供设备代码授权使用 |
| 重定向 URI | 设备代码登录流程无需填写 |
| Client Secret | 本桌面登录流程无需创建 |
| 网站地址 | 应用注册时可暂留空；公开项目地址确定后补充 |

Minecraft 应用审核用途说明，可复制：

> Moko Launcher is an independent desktop launcher for Minecraft: Java Edition, built for players in the ModMind ecosystem. It uses Microsoft's device authorization flow to let users sign in with their own Microsoft accounts, then uses Xbox Live and Minecraft Services to verify game ownership and retrieve the Java profile. Refresh tokens are encrypted using operating-system credential storage. The launcher provides isolated game instances, installation, mod management, backups and game launching.

审核材料中的项目公开地址、隐私说明地址与联系邮箱需要由项目持有者提供。2026-11-11，项目持有者提供上述 Client ID，已固定在账号服务中。首次实际设备代码请求返回 HTTP 401 / `AADSTS70002`；持有者修改公共客户端设置后，复验已成功签发设备代码，期限 900 秒，令牌端点返回预期的 `authorization_pending` 等待用户授权状态。完整账号授权、Xbox / Minecraft 身份交换与刷新仍待真实账号验收，Minecraft 应用审核状态仍待持有者提供。

同日，持有者完成网页授权后，Minecraft Services 的 `/authentication/login_with_xbox` 返回 HTTP 403 `Invalid app registration`。已将该错误转换为中文项目审核说明，并在账号页保留审核入口。持有者随后提交 Minecraft 应用审核，提供的确认页面显示 “Thank you for contacting Mojang Studios.”；当前等待 Mojang 邮件回复。审核成功后继续使用本 Client ID 验证完整登录与刷新。

`scripts/desktop-features.mjs` 在真实 Electron 中签发设备代码、核对系统剪贴板内容，并拦截验证系统浏览器打开调用；测试验证码与截图已遮盖。Electron 44 的 `clipboard.writeText` / `readText` 为异步方法，本项目等待其完成，参考 [Electron clipboard](https://www.electronjs.org/docs/latest/api/clipboard)。完整账号授权测试仍取决于应用获准访问 Minecraft Services。

官方参考：[应用注册](https://learn.microsoft.com/en-us/graph/auth-register-app-v2)、[设备授权流程](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-device-code)。

## 已有启动器会话调研

账号页已提供“从 PCL 同步”，实测 PCL 2.13.1.1。玩家确认后，Moko 校验游戏档案和游玩权限，并加密保存 Minecraft 会话。后续续期由 PCL 负责。HMCL 仍在格式调研阶段。两条登录路径的来源、用法与验证见 [已有启动器账号接入](existing-launcher-accounts.md)。
