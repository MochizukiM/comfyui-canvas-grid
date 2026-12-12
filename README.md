# ComfyUI Canvas Grid

给 ComfyUI 画布加一层**真正的网格**：随画布缩放、平移，并与 `Snap to grid size`（吸附网格）严格对齐。

ComfyUI 新版前端把背景图放进了 CSS 背景层，网格一旦用 CSS 画就固定在屏幕上，缩放平移时和节点对不上，没法用来定位节点。这个扩展把网格画进 canvas 坐标系（`LGraphCanvas.onDrawBackground` 钩子），所以：

- 缩放、平移时网格和节点完全同步
- 格距直接读取设置里的 `Snap to grid size`（默认 10），改吸附大小网格自动跟着变
- 每 5 格一条稍亮的线，方便对齐
- 线宽恒定为 1 屏幕像素，缩放到任何倍数都不糊
- 缩小到每格不足 7px 时自动按 2 倍跳格，避免密成一片

配合附带的 `user.css.example`，还能给画布背景图压一层 85% 纯黑遮罩，让节点在花哨壁纸上依然清晰。

## 安装

```bash
cd ComfyUI/custom_nodes
git clone https://github.com/<your-name>/comfyui-canvas-grid.git
```

或者直接把这个仓库的文件复制到 `ComfyUI/custom_nodes/comfyui-canvas-grid/`，目录结构必须是：

```
ComfyUI/custom_nodes/comfyui-canvas-grid/
├── __init__.py
└── web/
    └── canvas_grid.js
```

然后**完全重启 ComfyUI**（不是只刷新页面），再刷新浏览器。

## 可选：背景图压暗遮罩

把 `user.css.example` 的内容追加到你的 `user.css`：

- 新版前端：`ComfyUI/user/default/user.css`
- 旧版前端：`ComfyUI/web/user.css`

它会在画布背景图上盖一层 85% 纯黑（`--canvas-bg-mask`），网格由本扩展画在这层遮罩之上，所以不会被压暗。

## 调参

都在 `web/canvas_grid.js` 顶部：

| 常量 | 作用 | 默认 |
| --- | --- | --- |
| `GRID_LINE` | 细网格线颜色 | `rgba(255, 255, 255, 0.055)` |
| `GRID_LINE_MAJOR` | 每 5 格的亮线颜色 | `rgba(255, 255, 255, 0.10)` |
| `MAJOR_EVERY` | 每几格画一条亮线 | `5` |
| `MIN_SCREEN_STEP` | 屏幕上每格低于多少像素就跳格 | `7` |

遮罩浓度在 `user.css` 的 `--canvas-bg-mask`。

## 原理

`LGraphCanvas.onDrawBackground(ctx, visible_area)` 在绘制流程里的位置是：

```
清屏 → 背景图 → 分组 → 【onDrawBackground】 → 连线 → 节点
```

调用时 `ctx` 已经应用了画布的平移缩放矩阵，`visible_area` 是图坐标下的可视区域，所以按图坐标画线即可自然获得缩放、平移和吸附对齐。

## 兼容性

- 在 ComfyUI 新版前端（`#graph-canvas` + `--bg-img` 背景图机制，前端 ≥ 1.20.4）上开发验证
- 网格部分不依赖背景图，纯色画布下同样可用
- 遮罩部分依赖 ComfyUI 的 `--bg-img` 变量，没设背景图时不会生效

## License

MIT
