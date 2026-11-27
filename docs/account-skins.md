# 账号头像与皮肤

点击游戏账号列表中的头像或名称打开账号信息。离线账号可改名、选择 64×64 或 64×32 PNG、调整宽臂或细臂模型，并预览角色。保存后更新列表和侧栏头像。改名保留原 UUID，以便保留原单人存档的玩家身份。

预览支持拖动或用方向键旋转。64×64 的帽子、外衣、袖子和裤腿使用各自的外层几何；64×32 兼容旧版头部外层，并镜像另一侧手脚。预览使用 CSS 3D，贴图尺寸与布局对照 [skinview3d 的模型定义](https://github.com/bs-community/skinview3d/blob/master/src/model.ts)。

正版头像使用官方材质。PCL 同步优先读取对应的本地 PNG，缺失时下载已验证档案中的当前皮肤。玩家可从详情页手动刷新；正版账号在 Minecraft 官方服务管理游戏名称和皮肤。

离线皮肤保存在 `data/account-skins/`。选中带自定义皮肤的离线账号启动游戏时，Moko 启用本机材质服务并加载 [authlib-injector 1.2.8](https://github.com/yushijinhun/authlib-injector/releases/tag/v1.2.8)。组件来自官方 build 56，大小 349,681 字节，许可证为 AGPL-3.0-or-later。发布时原样分发，加载前检查 SHA-256。[组件来源和校验](../assets/runtime/README.md)

材质服务仅监听本机，并提供当前游戏需要的离线档案和皮肤。局域网或多人服务器中的其他玩家看到的皮肤取决于对方客户端和服务器采用的皮肤方案。正版账号保留官方认证路径。

Windows 打包版已实测从账号编辑保存细臂皮肤，进入 Minecraft 26.3 原版单人游戏后显示同一皮肤。[账号编辑](verification/account-skins/account-editor.png) · [游戏截图](verification/account-skins/game-skin.png) · [验证记录](verification/account-skins/result.json)
