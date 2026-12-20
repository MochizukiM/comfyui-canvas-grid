# ComfyUI Canvas Grid

给 ComfyUI 画布加一层**真正的网格**：随画布缩放、平移，并与 `Snap to grid size`（吸附网格）严格对齐。同时内置**背景图压暗遮罩**，颜色和不透明度可在设置面板里直接调。

ComfyUI 新版前端把背景图放进了 CSS 背景层，网格一旦用 CSS 画就固定在屏幕上，缩放平移时和节点对不上，没法用来定位节点。这个扩展把网格画进 canvas 坐标系（`LGraphCanvas.onDrawBackground` 钩子），所以：

- 缩放、平移时网格和节点完全同步
- 格距直接读取设置里的 `Snap to grid size`（默认 10），改吸附大小网格自动跟着变
- 每 5 格一条稍亮的线，方便对齐
- 线宽恒定为 1 屏幕像素，缩放到任何倍数都不糊
- 缩小到每格不足 7px 时自动按 2 倍跳格，避免密成一片

## 安装

```bash
cd ComfyUI/custom_nodes
git clone https://github.com/MochizukiM/comfyui-canvas-grid.git
```

或者直接把这个仓库的文件复制到 `ComfyUI/custom_nodes/comfyui-canvas-grid/`，目录结构必须是：

```
ComfyUI/custom_nodes/comfyui-canvas-grid/
├── __init__.py
└── web/
    └── canvas_grid.js
```

然后**完全重启 ComfyUI**（不是只刷新页面），再刷新浏览器。

## 设置项

所有设置都在 ComfyUI 的 **设置（齿轮）→ 画布网格** 下，修改后立即生效，无需刷新页面。

### 网格 → 可见度

| 设置项 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| 网格可见度（%） | 滑块 0–200 | `50` | 缩放网格线的不透明度：50 为默认观感，上限 200（可调到原来的 2 倍亮），0 为隐藏网格 |

### 遮罩

遮罩已经内置在扩展里，**不需要再改 `user.css`**。

| 设置项 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| 启用背景遮罩 | 开关 | 开 | 关闭后恢复画布原始背景图 |
| 遮罩颜色 | 颜色 | `000000`（纯黑） | 遮罩颜色，十六进制 |
| 遮罩不透明度（%） | 滑块 0–100 | `85` | 遮罩不透明度，0 为完全透明 |

遮罩叠在画布背景图之上、网格和节点之下，所以只压暗壁纸，不会影响节点和网格的亮度。如果画布没有设置背景图，遮罩会自动跳过，不会把纯色画布压暗。

> 旧版 `user.css.example` 里的遮罩规则已不再需要；如果你的 `user.css` 里还留着 `--canvas-bg-mask` 那段，可以删掉，留着也不会冲突（设置里的开关可以覆盖它）。

## 调参

网格线的基础颜色/透明度（即「网格可见度 100%」时的样子，默认 50% 为其一半）在 `web/canvas_grid.js` 顶部：

| 常量 | 作用 | 默认 |
| --- | --- | --- |
| `GRID_BASE_ALPHA` | 细网格线不透明度（100% 时） | `0.11`（50% 时 0.055） |
| `GRID_MAJOR_BASE_ALPHA` | 每 5 格的亮线不透明度（100% 时） | `0.20`（50% 时 0.10） |
| `GRID_VISIBILITY_MAX` | 可见度滑块上限（%） | `200` |
| `MAJOR_EVERY` | 每几格画一条亮线 | `5` |
| `MIN_SCREEN_STEP` | 屏幕上每格低于多少像素就跳格 | `7` |

## 原理

`LGraphCanvas.onDrawBackground(ctx, visible_area)` 在绘制流程里的位置是：

```
清屏 → 背景图 → 分组 → 【onDrawBackground】 → 连线 → 节点
```

调用时 `ctx` 已经应用了画布的平移缩放矩阵，`visible_area` 是图坐标下的可视区域，所以按图坐标画线即可自然获得缩放、平移和吸附对齐。

遮罩则是往 `<head>` 注入一条 `#graph-canvas` 的背景规则：

```css
background-image: linear-gradient(rgba(0, 0, 0, 0.85), rgba(0, 0, 0, 0.85)), var(--bg-img);
```

`#graph-canvas` 自身的 CSS 背景层位于 canvas 像素（网格、连线、节点）之下，因此遮罩只压暗背景图。

## 兼容性

- 在 ComfyUI 新版前端（`#graph-canvas` + `--bg-img` 背景图机制，前端 ≥ 1.20.4）上开发验证
- 网格部分不依赖背景图，纯色画布下同样可用
- 遮罩部分依赖 ComfyUI 的 `--bg-img` 变量，没设背景图时不会生效
- 「遮罩颜色」使用设置面板的 `color` 类型；很旧的前端若不支持会退化成文本框，直接填十六进制色值即可

## License

MIT
