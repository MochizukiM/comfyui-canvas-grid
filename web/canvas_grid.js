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
 * 2. 背景图遮罩：在画布背景图之上叠一层纯色半透明遮罩，颜色、不透明度和开关
 *    可在 ComfyUI 设置面板里调整（设置 → 画布网格 → 遮罩）。
 *    实现方式是往 <head> 注入一条 #graph-canvas 的背景规则：
 *      background-image: linear-gradient(遮罩), var(--bg-img)
 *    canvas 元素自身的 CSS 背景层位于 canvas 像素（网格、连线、节点）之下，
 *    所以遮罩只会压暗背景图，不会影响节点和网格的亮度。
 *
 * 3. 网格可见度：可在设置面板里调整（设置 → 画布网格 → 网格 → 可见度），
 *    以百分比缩放网格线的不透明度，0 即隐藏网格。
 */

// 网格线基础颜色与不透明度（100% 可见度时的值）
// 网格线基础颜色与不透明度（100% 可见度时的值；50% 即旧版默认观感：细线 0.055 / 亮线 0.10）
const GRID_BASE_ALPHA = 0.11; // 细网格线
const GRID_MAJOR_BASE_ALPHA = 0.2; // 每 5 格的亮线
const GRID_VISIBILITY_MIN = 0;
const GRID_VISIBILITY_MAX = 200; // 上限提高到 200%，50% 为默认观感
const GRID_VISIBILITY_DEFAULT = 50;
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

  // 网格线颜色按「可见度」设置实时换算；0 时直接不画
  const { vis, line, major: majorColor } = getGridColors();
  if (vis <= 0) return;

  // 基础格 = 吸附网格大小；屏幕太密时按 2 的倍数放大
  const base = getGridSize();
  let step = base;
  while (step * scale < MIN_SCREEN_STEP) step *= 2;

  const startX = Math.floor(x1 / step) * step;
  const startY = Math.floor(y1 / step) * step;

  ctx.save();
  ctx.lineWidth = 1 / scale; // 线宽恒定为 1 屏幕像素

  // 细网格
  ctx.strokeStyle = line;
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
    ctx.strokeStyle = majorColor;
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

/* ============================== 设置项 ============================== */

const SETTING_IDS = {
  gridVisibility: "CanvasGrid.Grid.Visibility",
  enabled: "CanvasGrid.Mask.Enabled",
  color: "CanvasGrid.Mask.Color",
  opacity: "CanvasGrid.Mask.Opacity",
};

const SETTING_DEFAULTS = {
  gridVisibility: GRID_VISIBILITY_DEFAULT, // 网格可见度百分比 0-200
  enabled: true,
  color: "000000", // 十六进制，不带 #（ComfyUI color 类型设置的存储格式）
  opacity: 85, // 遮罩不透明度百分比 0-100
};

const CATEGORY_ROOT = "画布网格";

const STYLE_ID = "canvas-grid-mask-style";
const SYNC_INTERVAL = 400; // 毫秒：兜底轮询的最小间隔，防止设置变更回调缺失时不同步

let settingRefs = {};
let settingsRegistered = false;
let lastMaskCss = null;
let lastSyncTime = 0;

function readSetting(key) {
  const fallback = SETTING_DEFAULTS[key];
  try {
    const v = app?.ui?.settings?.getSettingValue?.(SETTING_IDS[key]);
    if (v !== undefined && v !== null) return v;
  } catch (e) {
    /* ignore */
  }
  const ref = settingRefs[key];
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

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, Number.isFinite(n) ? n : 0));
}

function clamp01(n) {
  return clamp(n, 0, 1);
}

/** 按当前可见度换算网格线颜色，结果按可见度缓存，避免每帧拼字符串 */
let gridColorCache = { vis: null, line: "", major: "" };
function getGridColors() {
  const raw = Number(readSetting("gridVisibility"));
  const pct = clamp(
    Number.isFinite(raw) ? raw : GRID_VISIBILITY_DEFAULT,
    GRID_VISIBILITY_MIN,
    GRID_VISIBILITY_MAX
  );
  const vis = pct / 100;
  if (gridColorCache.vis !== vis) {
    gridColorCache = {
      vis,
      line: `rgba(255, 255, 255, ${+(GRID_BASE_ALPHA * vis).toFixed(4)})`,
      major: `rgba(255, 255, 255, ${+(GRID_MAJOR_BASE_ALPHA * vis).toFixed(4)})`,
    };
  }
  return gridColorCache;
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

  const enabled = !!readSetting("enabled");
  const [r, g, b] = parseHexColor(readSetting("color"));
  const rawOpacity = Number(readSetting("opacity"));
  const opacity = clamp01(
    (Number.isFinite(rawOpacity) ? rawOpacity : SETTING_DEFAULTS.opacity) / 100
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

/** 任意设置变更后：立即同步遮罩并重绘画布（网格可见度变化需要重绘才生效） */
function onSettingChanged() {
  syncMask(true);
  try {
    app?.canvas?.setDirty?.(true, true);
  } catch (e) {
    /* ignore */
  }
}

function registerSettings() {
  const settings = app?.ui?.settings;
  if (!settings || settingsRegistered) return;
  settingsRegistered = true;

  try {
    settingRefs.gridVisibility = settings.addSetting({
      id: SETTING_IDS.gridVisibility,
      name: "网格可见度（%）",
      category: [CATEGORY_ROOT, "网格", "可见度"],
      type: "slider",
      defaultValue: SETTING_DEFAULTS.gridVisibility,
      attrs: {
        min: GRID_VISIBILITY_MIN,
        max: GRID_VISIBILITY_MAX,
        step: 1,
      },
      tooltip:
        "调整网格线的明显程度：50 为默认观感，上限 200，0 为隐藏网格。",
      onChange: onSettingChanged,
    });

    settingRefs.enabled = settings.addSetting({
      id: SETTING_IDS.enabled,
      name: "启用背景遮罩",
      category: [CATEGORY_ROOT, "遮罩", "启用"],
      type: "boolean",
      defaultValue: SETTING_DEFAULTS.enabled,
      tooltip: "压暗画布背景图，让节点更清晰。网格画在遮罩之上，不受影响。",
      onChange: onSettingChanged,
    });

    settingRefs.color = settings.addSetting({
      id: SETTING_IDS.color,
      name: "遮罩颜色",
      category: [CATEGORY_ROOT, "遮罩", "颜色"],
      type: "color",
      defaultValue: SETTING_DEFAULTS.color,
      tooltip: "遮罩层的颜色，十六进制色值，例如 000000 为纯黑。",
      onChange: onSettingChanged,
    });

    settingRefs.opacity = settings.addSetting({
      id: SETTING_IDS.opacity,
      name: "遮罩不透明度（%）",
      category: [CATEGORY_ROOT, "遮罩", "不透明度"],
      type: "slider",
      defaultValue: SETTING_DEFAULTS.opacity,
      attrs: { min: 0, max: 100, step: 1 },
      tooltip: "0 为完全透明（无遮罩），100 为完全不透明。",
      onChange: onSettingChanged,
    });
  } catch (e) {
    console.warn("[CanvasGrid] 注册设置项失败：", e);
  }
}

app.registerExtension({
  name: "User.CanvasGrid",
  async setup() {
    registerSettings();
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
