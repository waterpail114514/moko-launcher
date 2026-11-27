# 社区与资源中心 Markdown

2026-11-16。社区作品介绍、版本记录与资源中心介绍、更新说明共用本地 Markdown 渲染。

## 复用与来源

比较了本机 ModMind `2.0.0-preview.2` 的 `src/renderer/src/workbenchMarkdown.ts`（AGPL-3.0-only）：已采用 Marked 15.0.7 解析 GFM，并对工作台链接、项目内图片和中文强调做专门适配。Moko 沿用同一解析器版本与 GFM / 单行换行配置；社区和 Modrinth 需要外部图片及部分 HTML 排版，因此使用独立的净化层，不移植工作台专用协议。

| 模块 | 固定版本 | 来源 | 许可证 | 用途 |
| --- | --- | --- | --- | --- |
| marked | 15.0.7 | https://github.com/markedjs/marked/tree/v15.0.7 | MIT | 标题、列表、GFM 表格、任务列表、引用、代码等解析 |
| dompurify | 3.4.16 | https://github.com/cure53/DOMPurify/tree/3.4.16 | MPL-2.0 OR Apache-2.0 | 浏览器内 HTML 标签和属性白名单净化 |

[Marked 配置文档](https://marked.js.org/using_advanced)建议对生成 HTML 使用 DOMPurify 等净化器。两者打包进现有 Electron / React 渲染端，无服务请求或额外运行时，断网仍可排版已有正文；外部图片按需请求。准确依赖、传递依赖及许可文本见 `package-lock.json`、`THIRD_PARTY_NOTICES.md`。

从此前 `community-compatibility` 和本轮 `markdown` 的实际 Windows 包头读取，渲染 JS 从 699,079 字节增加到 843,056 字节，增加 143,977 字节（约 140.6 KiB），包含解析、净化及本轮界面代码。沿用已有 Electron 的 DOM 能力，两个模块均在本地执行，社区与 Modrinth 共用一份渲染实现。

资源介绍沿用 `resources.project` 与目录缓存，更新说明沿用 `resources.versions`，界面和 MCP 读取同一份内容。正文链接通过已有 `url.open` 在系统浏览器打开；HTTPS 图片隐藏 Referer，加载失败显示替代文字。标题、表格、代码、图片均受正文容器约束，颜色跟随启动器主题。

## 验证

实际桌面窗口与自动检查结果记录在 [Markdown 验收](verification/markdown/README.md)。
