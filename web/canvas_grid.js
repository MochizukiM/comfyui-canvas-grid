import { app } from "../../scripts/app.js";

/**
 * 画布网格：在画布坐标系里绘制，随缩放/平移变换，与吸附网格（默认 10px）对齐。
 *
 * 挂的是 LGraphCanvas 的 onDrawBackground 钩子。这个钩子在绘制流程里的位置是：
 *   清屏 → 背景图 → 分组 → 【onDrawBackground】 → 连线 → 节点
 * 且调用时 ctx 已经应用了画布的平移缩放矩阵，所以直接按图坐标画线即可，
 * 网格天然跟节点同步缩放、跟吸附位置对齐，并且位于背景图/遮罩之上、节点之下。
 */

const GRID_LINE = "rgba(255, 255, 255, 0.055)"; // 细网格线
const GRID_LINE_MAJOR = "rgba(255, 255, 255, 0.10)"; // 每 5 格的亮线
const MAJOR_EVERY = 5; // 每几格加一条亮线
const MIN_SCREEN_STEP = 7; // 屏幕上每格小于这个像素就逐级放大，避免糊成一片

function getGridSize() {
  try {
    const v = app?.ui?.settings?.getSettingValue?.("Comfy.SnapToGrid.GridSize");
    if (typeof v === "number" && v > 0) return v;
  } catch (e) {
    /* 新前端可能没有这个旧接口，忽略 */
  }
  return window.LiteGraph?.CANVAS_GRID_SIZE || 10;
}

function drawGrid(canvas, ctx, area) {
  const scale = canvas?.ds?.scale || 1;
  if (!area || scale < 0.1) return;
  const [x1, y1, w, h] = area;
  if (!w || !h) return;
  const x2 = x1 + w;
  const y2 = y1 + h;

  // 基础格 = 吸附网格大小；屏幕太密时按 2 的倍数放大
  const base = getGridSize();
  let step = base;
  while (step * scale < MIN_SCREEN_STEP) step *= 2;

  const startX = Math.floor(x1 / step) * step;
  const startY = Math.floor(y1 / step) * step;

  ctx.save();
  ctx.lineWidth = 1 / scale; // 线宽恒定为 1 屏幕像素

  // 细网格
  ctx.strokeStyle = GRID_LINE;
  ctx.beginPath();
  for (let x = startX; x <= x2; x += step) {
    ctx.moveTo(x, y1);
    ctx.lineTo(x, y2);
  }
  for (let y = startY; y <= y2; y += step) {
    ctx.moveTo(x1, y);
    ctx.lineTo(x2, y);
  }
  ctx.stroke();

  // 每 MAJOR_EVERY 格一条亮线（对齐用）
  const major = step * MAJOR_EVERY;
  if (major * scale >= MIN_SCREEN_STEP * 2) {
    const mx = Math.floor(x1 / major) * major;
    const my = Math.floor(y1 / major) * major;
    ctx.strokeStyle = GRID_LINE_MAJOR;
    ctx.beginPath();
    for (let x = mx; x <= x2; x += major) {
      ctx.moveTo(x, y1);
      ctx.lineTo(x, y2);
    }
    for (let y = my; y <= y2; y += major) {
      ctx.moveTo(x1, y);
      ctx.lineTo(x2, y);
    }
    ctx.stroke();
  }

  ctx.restore();
}

app.registerExtension({
  name: "User.CanvasGrid",
  async setup() {
    const canvas = app.canvas;
    if (!canvas || canvas.__userGridPatched) return;
    canvas.__userGridPatched = true;

    const prev = canvas.onDrawBackground;
    canvas.onDrawBackground = function (ctx, visibleArea) {
      if (prev) prev.apply(this, arguments);
      drawGrid(this, ctx, visibleArea);
    };

    // 立即重绘一次，不用等下一次交互
    canvas.setDirty(true, true);
  },
});
