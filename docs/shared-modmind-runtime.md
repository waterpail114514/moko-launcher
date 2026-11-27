# 复用本机 ModMind 运行环境

2026-11-12，按用户提出的“提供不附带 Node、复用 ModMind Node 的版本”进行可行性检查。

## 本机验证

本机安装版 `D:/Program Files (x86)/Modmind/ModMind.exe`（应用版本 1.4.27）开启了 Electron `runAsNode` fuse。以独立子进程、`ELECTRON_RUN_AS_NODE=1` 启动后，实际报告 Electron 44.7.0、Node 24.21.0；没有执行 ModMind 工作台入口。

在该进程中：

- 成功加载 Moko 发行包 `app.asar` 内的 `@xmcl/core`，`generateArguments` 可用。
- 成功运行从 Moko 源码独立打包的 `JavaManager`，识别本机 10 套 Java。
- `resolve('1.21.1')` 返回 Java 21。

结果见 `verification/shared-modmind-runtime/result.json`。本轮仅做运行环境与部分业务能力验证；完整界面通信、安装、启动、取消恢复及登录凭据适配属于后续实现。本轮只读使用 ModMind，没有修改其程序、工作区或用户设置。

ModMind 工作区本身已有同类实现：`src/main/externalAgents.ts` 的 `mcpRuntime()` 以 `process.execPath` 加该环境变量运行 MCP，`src/main/developer/service.ts` 的 `launchRuntime()` 通过相同运行环境 fork 开发工具。参考工作区 HEAD 为 `89b6fdc6f377e0fd188a94a9d1424e91e1c0950c`，许可证 AGPL-3.0-only，工作区另有未提交修改。

## 适合的产品形态

联动轻量版使用 React + Tauri / 系统 WebView2 展示界面。由 Moko 启动独立的后台进程，执行程序来自已安装 ModMind，加载 Moko 自己交付的 TypeScript 业务与依赖。复用运行环境后，现有 XMCL 和 ModMind 下载代码可继续使用，Rust 主要负责外壳与系统交互。

后台进程由 Moko 管理，数据、任务与登录凭据保留 Moko 自己的作用域；ModMind 工作台窗口无需随之打开。完整安装包体积需在薄壳和后端适配完成后测量。

联动版要求本机存在受支持的 ModMind。独立版可以继续提供自带运行环境的分发方式，两者使用相同业务能力。Moko 更新保持业务参数、存储和协议兼容，选择运行环境不改变功能范围。

## 需要适配的部分

- 把 Electron preload / IPC 换为 Tauri 与独立后台之间的请求、响应和事件通道。
- 窗口、文件选择、拖拽、浏览器、剪贴板、图片与凭据加密由薄壳提供；Node 模式下的进程只运行后台业务。
- 探测 ModMind 安装位置及运行环境版本，启动时执行能力握手；版本不匹配、卸载、移动、正在更新时提供明确的恢复入口。
- 协调 ModMind 更新与正在使用其可执行文件的后台进程，覆盖任务恢复与重新连接。
- 限制通信端点与操作范围，沿用 `LauncherService` 的输入校验、实例锁与结构化结果。

参考：[Electron 环境变量](https://www.electronjs.org/docs/latest/api/environment-variables#electron_run_as_node)、[Electron fuses](https://www.electronjs.org/docs/latest/tutorial/fuses#runasnode)。
