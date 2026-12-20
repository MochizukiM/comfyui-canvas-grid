import { app } from "../../scripts/app.js";

/**
 * ComfyUI Canvas Grid
 *
 * 1. 画布网格：在画布坐标系里绘制，随缩放/平移变换，与吸附网格（默认 10px）对齐。
 *    挂的是 LGraphCanvas 的 onDrawBackground 钩子。这个钩子在绘制流程里的位置是：
 *      清屏 → 背景图 → 分组 → 【onDrawBackground】 → 连线 → 节点
 *    且调用时 ctx 已经应用了画布的平移缩放矩阵，所以直接按图坐标画线即可，
 *    网格天然跟节点同步缩放、跟吸附位置对齐，并且位于背景图/遮罩之上、节点之下。
 *
 * 2. 背景图遮罩：在画布背景图之上叠一层纯色半透明遮罩，颜色和不透明度可在
 *    ComfyUI 设置面板里调整（设置 → Canvas Grid → Mask）。
 *    实现方式是往 <head> 注入一条 #graph-canvas 的背景规则：
 *      background-image: linear-gradient(遮罩), var(--bg-img)
 *    canvas 元素自身的 CSS 背景层位于 canvas 像素（网格、连线、节点）之下，
 *    所以遮罩只会压暗背景图，不会影响节点和网格的亮度。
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

/* ============================ 背景图遮罩设置 ============================ */

const SETTING_IDS = {
  enabled: "CanvasGrid.Mask.Enabled",
  color: "CanvasGrid.Mask.Color",
  opacity: "CanvasGrid.Mask.Opacity",
};

const MASK_DEFAULTS = {
  enabled: true,
  color: "000000", // 十六进制，不带 #（ComfyUI color 类型设置的存储格式）
  opacity: 85, // 百分比 0-100
};

const STYLE_ID = "canvas-grid-mask-style";
const SYNC_INTERVAL = 400; // 毫秒：兜底轮询的最小间隔，防止设置变更回调缺失时不同步

let maskSettingRefs = {};
let maskSettingsRegistered = false;
let lastMaskCss = null;
let lastSyncTime = 0;

function readMaskSetting(key) {
  const fallback = MASK_DEFAULTS[key];
  try {
    const v = app?.ui?.settings?.getSettingValue?.(SETTING_IDS[key]);
    if (v !== undefined && v !== null) return v;
  } catch (e) {
    /* ignore */
  }
  const ref = maskSettingRefs[key];
  if (ref && typeof ref === "object" && "value" in ref) return ref.value;
  return fallback;
}

/** 把 #rgb / #rrggbb / rgb / rrggbb 解析成 [r, g, b]，解析失败回退纯黑 */
function parseHexColor(input) {
  let hex = String(input ?? "").trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(hex)) {
    hex = hex
      .split("")
      .map((c) => c + c)
      .join("");
  }
  if (/^[0-9a-f]{6}$/i.test(hex)) {
    return [
      parseInt(hex.slice(0, 2), 16),
      parseInt(hex.slice(2, 4), 16),
      parseInt(hex.slice(4, 6), 16),
    ];
  }
  return [0, 0, 0];
}

function clamp01(n) {
  return Math.max(0, Math.min(1, Number.isFinite(n) ? n : 0));
}

/**
 * 根据当前设置同步遮罩样式。
 * force = true 时忽略节流（设置变更回调、启动时调用）。
 */
function syncMask(force = false) {
  const canvasEl = document.getElementById("graph-canvas");
  if (!canvasEl) return;
  const now = performance.now();
  if (!force && now - lastSyncTime < SYNC_INTERVAL) return;
  lastSyncTime = now;

  const enabled = !!readMaskSetting("enabled");
  const [r, g, b] = parseHexColor(readMaskSetting("color"));
  const rawOpacity = Number(readMaskSetting("opacity"));
  const opacity = clamp01(
    (Number.isFinite(rawOpacity) ? rawOpacity : MASK_DEFAULTS.opacity) / 100
  );

  const common =
    "background-size:cover!important;" +
    "background-position:center!important;" +
    "background-repeat:no-repeat!important;";

  let css = "";
  if (enabled) {
    // 只有画布确实设置了背景图时才叠遮罩，避免把纯色画布也压暗
    const wallpaper = getComputedStyle(canvasEl)
      .getPropertyValue("--bg-img")
      .trim();
    if (wallpaper && wallpaper !== "none") {
      const mask = `rgba(${r}, ${g}, ${b}, ${opacity})`;
      css =
        `#graph-canvas{background-image:` +
        `linear-gradient(${mask}, ${mask}),var(--bg-img)!important;` +
        common +
        `}`;
    }
  } else {
    // 关闭时显式还原为纯背景图，压掉 user.css 里可能残留的遮罩规则
    css =
      `#graph-canvas{background-image:var(--bg-img, none)!important;` +
      common +
      `}`;
  }

  if (css === lastMaskCss) return;
  lastMaskCss = css;

  let styleEl = document.getElementById(STYLE_ID);
  if (!styleEl) {
    styleEl = document.createElement("style");
    styleEl.id = STYLE_ID;
    document.head.appendChild(styleEl);
  }
  styleEl.textContent = css;
}

function registerMaskSettings() {
  const settings = app?.ui?.settings;
  if (!settings || maskSettingsRegistered) return;
  maskSettingsRegistered = true;

  try {
    maskSettingRefs.enabled = settings.addSetting({
      id: SETTING_IDS.enabled,
      name: "Enable wallpaper mask",
      category: ["Canvas Grid", "Mask", "Enable"],
      type: "boolean",
      defaultValue: MASK_DEFAULTS.enabled,
      tooltip:
        "Dim the canvas background image so nodes stay readable. The grid is drawn above the mask and is not affected.",
      onChange: () => syncMask(true),
    });

    maskSettingRefs.color = settings.addSetting({
      id: SETTING_IDS.color,
      name: "Mask color",
      category: ["Canvas Grid", "Mask", "Color"],
      type: "color",
      defaultValue: MASK_DEFAULTS.color,
      tooltip: "Mask layer color in hex, e.g. 000000 for pure black.",
      onChange: () => syncMask(true),
    });

    maskSettingRefs.opacity = settings.addSetting({
      id: SETTING_IDS.opacity,
      name: "Mask opacity (%)",
      category: ["Canvas Grid", "Mask", "Opacity"],
      type: "slider",
      defaultValue: MASK_DEFAULTS.opacity,
      attrs: { min: 0, max: 100, step: 1 },
      tooltip: "0 = no mask, 100 = fully opaque.",
      onChange: () => syncMask(true),
    });
  } catch (e) {
    console.warn("[CanvasGrid] failed to register mask settings:", e);
  }
}

app.registerExtension({
  name: "User.CanvasGrid",
  async setup() {
    registerMaskSettings();
    syncMask(true);

    const canvas = app.canvas;
    if (!canvas || canvas.__userGridPatched) return;
    canvas.__userGridPatched = true;

    const prev = canvas.onDrawBackground;
    canvas.onDrawBackground = function (ctx, visibleArea) {
      if (prev) prev.apply(this, arguments);
      drawGrid(this, ctx, visibleArea);
      syncMask(); // 节流兜底：设置变更回调未触发时也能同步
    };

    // 立即重绘一次，不用等下一次交互
    canvas.setDirty(true, true);
  },
});
