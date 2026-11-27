# 资源中文名

2026-11-11 首批收录 MC 百科公开列表中 5,581 条含中文的名称：模组 4,769、
整合包 812。只提取中文名、原名、缩写、类别和来源编号，没有抓取介绍正文与图片。
名称表 329,771 字节，gzip 约 140 KB。每条原始来源可由编号定位。

`src/shared/modNames.ts` 的少量手工校订优先，随后按类别和上游标题 / slug /
缩写精确匹配，含糊缩写保持原文。中文搜索先查确切译名，唯一的部分匹配才转成
原名查询。在线目录及本地 JAR 使用同一索引；在线资源仍保留上游原名与介绍。

MC 百科列表覆盖模组与整合包。资源包和光影已共用同一类别接口；本批尚无这两类
来源条目，继续显示原名，待有可追溯的通用译名再补入。没有按数量生成中文翻译。

复现：`node scripts/update-mcmod-names.mjs`。默认读取 240 页模组列表、最多
60 页整合包列表；单路请求，间隔至少 1.2 秒，响应 429 时按 Retry-After 退避，
遇到站点验证保存进度并停止。页面仅缓存在 `.local/`，运行启动器不会抓取百科。
更新结果和来源摘要分别保存于 `src/shared/data/mcmod-names.json` 与
`mcmod-names.source.json`。部署更新时沿用来源通知。

来源：[模组列表](https://www.mcmod.cn/modlist.html)、
[整合包列表](https://www.mcmod.cn/modpack.html)。页面标示开放编辑内容使用
[CC BY-NC-SA 3.0](https://creativecommons.org/licenses/by-nc-sa/3.0/)，通知见
`SOURCE_DATA_NOTICES.md`，随程序分发。
