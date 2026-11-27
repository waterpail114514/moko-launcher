# Campfire 技术路径调研

2026-11-11 阅读 Xocio/Campfire 的 main 分支，项目配置版本 1.1.31。
本轮仅调研，按用户要求暂不接入。

| 层 | 路线与职责 |
| --- | --- |
| 桌面 | C#、WPF、.NET Framework 4.8；Release 使用 ILRepack 合并 dnlib，面向 Windows |
| 联机 | EasyTier 2.6.4 独立进程；`no_tun=true`，端口转发、直连与中转，TCP / UDP 白名单 |
| 组件分发 | 首次使用按需下载，多个源测速，支持 ZIP Range 提取所需文件，固定 SHA-256 校验 |
| 房间 | 本机 loopback 房间服务，通过 EasyTier 转发；邀请码、玩家状态、模组清单和文件服务 |
| 游戏 | Java Agent + ASM，在本机附加至游戏；自动开放局域网、欢迎消息和 Tab 信息；按需准备 Mojang 映射 |
| 模组同步 | SHA-1 / CurseForge 指纹匹配官方文件；可选择房主供给；先完成下载校验，再替换，旧文件备份 |
| 在线服务 | Cloudflare 提供大厅、更新与 CurseForge 查询；正式构建注入服务地址；自行编译默认不连服务 |
| PCL 修复 | dnlib 按方法和 IL 特征改写程序集；社区版定位单文件包内程序集并原位修改，先备份和验证 |

## 对 Moko 的建议

保留现有 Electron / React / TypeScript / XMCL 路线。联机作为独立业务服务，
启动并管理 EasyTier 子进程，复用现有下载、进度、校验、取消和实例任务锁。
先提供创建 / 加入房间与指定游戏端口，再补局域网发现、模组同步与大厅。
Moko 自己启动游戏时，可在启动参数中装配 Agent；自动开放局域网、映射兼容
与其他启动器正在运行的游戏检测，需要逐个游戏 / 加载器组合验证。

这项建议依据组件边界作出。Campfire 的 C# 页面和业务层需要重写或独立桥接；
EasyTier 本身可以独立复用。暂未下载运行 Campfire，也没有把其代码移植进 Moko。

Campfire 为 GPL-3.0，EasyTier 为 LGPL-3.0，ASM 为 BSD-3-Clause；实际复用前
按选定版本记录通知与源码来源。

## 已读来源

- [项目与功能](https://github.com/Xocio/Campfire)
- [项目配置](https://github.com/Xocio/Campfire/blob/main/src/Campfire/Campfire.csproj)
- [EasyTier 配置](https://github.com/Xocio/Campfire/blob/main/src/Campfire/Link/Runtime/EasyTierConfig.cs)
- [EasyTier 组件下载](https://github.com/Xocio/Campfire/blob/main/src/Campfire/Link/Runtime/EasyTierPackage.cs)
- [本机房间服务](https://github.com/Xocio/Campfire/blob/main/src/Campfire/Link/Room/RoomServer.cs)
- [模组同步](https://github.com/Xocio/Campfire/blob/main/src/Campfire/Mods/ModSync.cs)
- [游戏映射](https://github.com/Xocio/Campfire/blob/main/src/Campfire/Link/Minecraft/GameMappings.cs)
- [联网说明](https://github.com/Xocio/Campfire/blob/main/NETWORK.md)
