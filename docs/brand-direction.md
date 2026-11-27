# 品牌与 Logo 建议方向

产品名称：**Moko Launcher**。

状态：保留茉可人物形象，从原画风 v7/v9 继续简化。当前候选为 v11：以 v9 的构图和五官为参照制成路径 SVG，手工修整眼睛，并从 SVG 导出透明 PNG。

## 当前方向：茉可人物形象与独立构图

以正式茉可立绘为角色参考，保留猫耳、深色长发、红橙眼睛、青绿连帽衫和金色方形发夹。从头绘制新构图，让茉可身份保持清楚。用户确认茉可只有头顶两只猫耳；侧面人耳统一以头发遮盖，后续素材沿用这一角色约束。

用户明确要求去掉外圈、放大眼睛，并为 Logo 添加小而自然的嘴巴。当前从原画风头像逐步减少细节，保留脸型、眼睛与神态；细节丰富的版本作为独立头像和角色插画素材保留。角色插画添加小而自然的嘴巴，无嘴巴原稿一并保留。

## 已保存角色素材

- [茉可头像 v1，微笑版](../assets/character/moko-portrait-v1.png)
- [茉可头像 v1，无嘴巴原稿](../assets/character/moko-portrait-v1-no-mouth.png)
- [imagegen 生成与编辑提示词](../assets/character/moko-portrait-v1.prompt.md)

两张均为 1254 × 1254 的透明 PNG。图像的发丝、阴影与服装细节适用于头像和插画展示。

## 简化 Logo 候选

- [当前候选 v11：SVG 源文件](../assets/branding/moko-launcher-logo-v11-eyes.svg)：眼白、眼线、虹膜下沿、瞳孔与高光采用手工修整的连续曲线；局部清理覆盖了描摹碎边。
- [v11：2048 像素透明 PNG](../assets/branding/moko-launcher-logo-v11-eyes-2048.png)
- [v11：原尺寸透明 PNG](../assets/branding/moko-launcher-logo-v11-eyes.png)
- [矢量制作、导出、验证与工具记录](branding/vector-v11/README.md)
- [修整后的眼睛放大图](branding/vector-v11/eyes-after.png)
- [矢量描摹基版 v10](../assets/branding/moko-launcher-logo-v10-vector.svg)
- [原画风简化 v9，矢量参照图](../assets/branding/moko-launcher-logo-v9-refined.png)：以 v7 为基础，减少发丝、耳毛细节和阴影层次，保留原来的脸型、眼睛与小嘴。
- [v9 的 256 像素预览](../assets/branding/moko-launcher-logo-v9-refined-256.png)
- [v9 的 64 像素预览](../assets/branding/moko-launcher-logo-v9-refined-64.png)
- [v9 提示词](../assets/branding/moko-launcher-logo-v9-refined.prompt.md)

### 前轮对照

- [原画风头像 v7](../assets/branding/moko-launcher-logo-v7-original-style.png)：沿用 v5 原画眼睛与线条，去掉侧面人耳并添加小幅闭口微笑。
- [极简头像 v8](../assets/branding/moko-launcher-logo-v8-minimal.png)：沿用 v6 正脸、平直上眼线和简单红橙眼睛，确认仅有猫耳并添加小嘴巴。
- [v7 提示词](../assets/branding/moko-launcher-logo-v7-original-style.prompt.md)
- [v8 提示词](../assets/branding/moko-launcher-logo-v8-minimal.prompt.md)

当前候选保留红橙眼睛、猫耳、深色头发、金色发夹和青绿领口，采用小嘴巴、无外圈构图。SVG 包含独立路径与平滑渐变；PNG 由 SVG 按目标尺寸直接渲染，已导出 16、24、32、48、64、128、256、512、1024、1254、2048 像素。v7、v8、v9 和 v10 保留为前轮对照。

## 资产要求

实例外观采用与应用 Logo 分开的默认素材：三套低饱和配色的像素地形封面、草地方块图标，源文件为 `src/renderer/src/InstanceArtwork.tsx` 内的 SVG。本项目绘制并随程序离线提供。整合包有项目图标时优先使用；每个实例均可独立自定义封面和头像，支持恢复默认。茉可形象继续用于应用品牌。

- 应用图标优先保证 16、24、32、48、128 和 256 像素下的识别度。
- 图形标志与 `Moko Launcher` 字标分离使用。
- 提供适用于浅色、深色背景的版本，保留透明背景。
- 最终选定方案保留可维护的源文件，并导出所需的 PNG、ICO 和平台资产。

## 角色参考资产

- `E:\waterpail\桌面\新建文件夹\modmind\src\renderer\src\assets\model-characters\modmind.webp`
- `E:\waterpail\桌面\新建文件夹\modmind\src\renderer\src\assets\onboarding\moko-poses.png`

参考文件用于保持茉可身份与风格。当前已交付角色插画素材，正式 Logo 尚待选定。
