# 本机 ModMind 账号复用

2026-11-15：主登录入口已升级为系统浏览器原生登录，详见 [作品与账号接入](modmind-works.md)。下方保留旧版自动检测的验证记录。新社区 API 使用独立的设备访问令牌；已有旧会话可继续用于兼容操作，连接作品库时由用户在浏览器明确授权 Moko，完成后移除旧版会话凭据。

2026-11-13，按用户要求接入「先尝试本机已登录 ModMind，成功则跳过登录窗口，失效或缺失则回退官网正常登录页」。

## 已实现

启动时异步检查同一系统用户的 `%APPDATA%/modmind/device-credentials.json`；点击登录也会先尝试复用。读取过程只读，支持 ModMind 官网的 v1 账号记录；自定义模型提供商跳过。

Windows 适配实际验证了 Chromium `v10` AES-GCM 凭据与 `Local State/os_crypt.encrypted_key` 的 DPAPI 主密钥格式。解密只在主进程内完成，PowerShell 使用隐藏窗口和标准输入；密钥、Cookie、模型 Key 均不进入界面、命令行参数和日志。ModMind 的原始文件、模型线路和额度保持原状。

本机候选凭据必须经固定官网账号接口验证，账号 ID 和显示名只采用服务端响应。通过后 Moko 加密保存 `{schemaVersion:3,source:'modmind',accountId,name}`，设备 Key 留在 ModMind 原存储；刷新和发布时重新读取最新 Key。已有 Moko 网页登录优先，自动检测不切换当前账号。退出 Moko 账号会记住退出状态；再次明确点击登录才恢复自动接入。

## 当前官网依赖

真实只读验证结果：

| 已有凭据 | 现有接口 | 结果 |
| --- | --- | --- |
| 本机 ModMind 模型 Key | `GET /api/device/usage` | 200，可查询用量，响应无账号 ID |
| 同一 Key | `GET /api/auth/me`，Bearer | 401 |
| 现有设备 Link access token | `GET /api/link/v1/devices` | 200，仅设备列表，响应无账号 ID |
| 同一 Link access token | `GET /api/auth/me`，Bearer | 401 |

当前官网将网页登录与设备/模型授权分开。Moko 已接好候选读取、身份校验和回退，但当前会回退正常登录页；真实免登录验收等待官网支持身份互认。本机文件中的用户名或账号编号只作存储记录，权限以服务端验证结果为准。

## 提供给官网开发者的最小接口约定

让现有 `GET https://ether-studio.top/api/auth/me` 同时接受官网下发的 ModMind 设备 Key：

```http
Authorization: Bearer <ModMind device key>
Accept: application/json
```

```json
{
  "success": true,
  "data": { "id": "与网页登录一致且稳定的用户ID", "username": "显示名称" }
}
```

只返回账号资料，不返回模型 Key、其他线路、Cookie 或密码。服务端验证 Key 所属用户，失效/撤销时返回 401；身份查询不消耗模型额度，免费用户和余额为零的用户也可查询自己的账号。服务端角色继续决定访问权限。Moko 客户端和目录维护端均已按此协议实现，接口上线后可直接验证自动接入。若官网改用独立身份接口，应同步修改两端固定地址。

该方式复用当前账号凭据读取身份，不新增设备登记、模型切换、付费请求或令牌刷新操作。

## 源码与验证

只读参考 ModMind `src/main/index.ts` 的 `StoredDeviceCredentials`、`readDeviceCredentials` 与 `deviceCredentialsFile`，以及 `deviceIntegration.ts` 的现有请求协议；ModMind 版本 `2.0.0-preview.2`，AGPL-3.0-only。Moko 适配为本项目独立实现，源码位于 `modmindLocalSession.ts`、`modmindAccount.ts` 和 `directory/modmindAuth.ts`，本轮未修改 ModMind。

自动化覆盖跨应用加密格式、损坏密文、第三方提供商过滤、身份校验、自动接入、Key 更新、加密引用保存、保持退出、明确重连、后台响应取消、服务端暂未互认时回退及目录端验证。实际解密与只读接口探测在当前 Windows 用户下完成，输出仅保留响应字段名和状态码。
