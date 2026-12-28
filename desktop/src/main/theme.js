'use strict';

/**
 * 主题与设计 token（与 Android 版 BoardCanvasRenderer.palette / UiTokens 同源）。
 * 暗色卡面上的次级文字与状态色会做 WCAG 对比度校正：
 *  - 次级文字 ≥ 6.0:1（AA_STRONG）
 *  - 辅助文字 / 状态色 ≥ 4.8:1（AA_TEXT）
 */

const PALETTES = {
  door: {
    name: '中式暗夜玻璃',
    dark: true,
    tech: false,
    bgTop: [19, 21, 26],
    bgBot: [8, 9, 12],
    cardBg: [255, 255, 255, 20],
    cardBorder: [255, 255, 255, 26],
    accent: [233, 199, 124],
    textMain: [246, 243, 236],
    textSub: [184, 179, 168],
    textMuted: [126, 122, 114],
    trackBg: [255, 255, 255, 30],
    ok: [123, 216, 168],
    warn: [242, 180, 92],
    crit: [240, 121, 106]
  },
  tech: {
    name: '科技蓝面板',
    dark: true,
    tech: true,
    bgTop: [9, 22, 40],
    bgBot: [2, 6, 13],
    cardBg: [96, 190, 255, 22],
    cardBorder: [56, 189, 248, 46],
    accent: [34, 211, 238],
    textMain: [228, 242, 255],
    textSub: [152, 184, 212],
    textMuted: [96, 128, 158],
    trackBg: [56, 189, 248, 38],
    ok: [56, 220, 170],
    warn: [250, 204, 21],
    crit: [248, 113, 113]
  },
  oled: {
    name: '纯黑防烧屏',
    dark: true,
    tech: false,
    bgTop: [0, 0, 0],
    bgBot: [0, 0, 0],
    cardBg: [14, 16, 20, 255],
    cardBorder: [255, 255, 255, 30],
    accent: [245, 200, 90],
    textMain: [244, 246, 250],
    textSub: [180, 188, 202],
    textMuted: [118, 127, 142],
    trackBg: [255, 255, 255, 28],
    ok: [72, 211, 158],
    warn: [251, 191, 36],
    crit: [248, 113, 113]
  },
  /**
   * 毛玻璃 · 深色
   * 参数取自公开玻璃态规范：底色 alpha 0.10、边框 alpha 0.22、模糊 14–24px、饱和 160%。
   * 浅色变体见 glassLight；渲染层细节见 renderer/shared/glass.css。
   */
  glass: {
    name: '毛玻璃 · 深色',
    dark: true,
    tech: false,
    glass: true,
    bgTop: [15, 19, 32],
    bgBot: [7, 9, 16],
    cardBg: [255, 255, 255, 26],
    cardBorder: [255, 255, 255, 56],
    accent: [142, 170, 255],
    textMain: [242, 245, 255],
    textSub: [200, 209, 234],
    textMuted: [164, 176, 204],
    trackBg: [255, 255, 255, 38],
    ok: [104, 222, 178],
    warn: [250, 196, 108],
    crit: [255, 130, 140]
  },
  /** 毛玻璃 · 浅色：白底 alpha 0.62、边框 alpha 0.85，保证浅色背景下玻璃层次仍然可见。 */
  glassLight: {
    name: '毛玻璃 · 浅色',
    dark: false,
    tech: false,
    glass: true,
    bgTop: [236, 241, 252],
    bgBot: [222, 231, 248],
    cardBg: [255, 255, 255, 158],
    cardBorder: [255, 255, 255, 216],
    accent: [58, 106, 245],
    textMain: [22, 30, 46],
    textSub: [58, 70, 96],
    textMuted: [88, 101, 128],
    trackBg: [22, 34, 60, 38],
    ok: [22, 150, 110],
    warn: [176, 112, 8],
    crit: [196, 52, 66]
  },
  /**
   * 液态玻璃 · 深色（iOS 26 Liquid Glass）
   * 中性底色（不带彩光），玻璃质感来自边缘位移折射与镜面高光；
   * 渲染层见 renderer/shared/liquid-glass.css。
   */
  liquid: {
    name: '液态玻璃 · 深色',
    dark: true,
    tech: false,
    glass: false,
    liquid: true,
    bgTop: [18, 20, 26],
    bgBot: [10, 11, 15],
    cardBg: [255, 255, 255, 20],
    cardBorder: [255, 255, 255, 46],
    accent: [198, 214, 255],
    textMain: [244, 246, 250],
    textSub: [201, 207, 220],
    textMuted: [160, 168, 184],
    trackBg: [255, 255, 255, 34],
    ok: [104, 222, 178],
    warn: [250, 196, 108],
    crit: [255, 130, 140]
  },
  /** 液态玻璃 · 浅色：中性浅灰底（不是纯白），避免整屏刺眼。 */
  liquidLight: {
    name: '液态玻璃 · 浅色',
    dark: false,
    tech: false,
    glass: false,
    liquid: true,
    bgTop: [198, 205, 217],
    bgBot: [178, 188, 203],
    cardBg: [255, 255, 255, 71],
    cardBorder: [255, 255, 255, 128],
    accent: [34, 66, 138],
    textMain: [18, 22, 30],
    textSub: [54, 62, 76],
    textMuted: [78, 86, 102],
    trackBg: [22, 34, 60, 34],
    ok: [22, 150, 110],
    warn: [176, 112, 8],
    crit: [196, 52, 66]
  }
};

function composite(fg, bg) {
  const a = fg[3] == null ? 1 : fg[3] / 255;
  return [0, 1, 2].map((i) => Math.round(fg[i] * a + bg[i] * (1 - a)));
}

function luminance(rgb) {
  const ch = rgb.slice(0, 3).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

function contrast(a, b) {
  const l1 = luminance(a);
  const l2 = luminance(b);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

/** 沿背景反方向以 2% 步进提亮/压暗，直到达到目标对比度（最多 50 步）。 */
function ensureContrast(color, surface, target) {
  const out = color.slice(0, 3);
  if (contrast(out, surface) >= target) return out;
  const towardLight = luminance(surface) < 0.5;
  for (let i = 0; i < 50; i++) {
    for (let k = 0; k < 3; k++) {
      out[k] = towardLight ? Math.min(255, out[k] + Math.round(255 * 0.02)) : Math.max(0, out[k] - Math.round(255 * 0.02));
    }
    if (contrast(out, surface) >= target) return out;
  }
  return out;
}

function blend(a, b, t) {
  return [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * t));
}

function rgba(c) {
  const a = c[3] == null ? 1 : c[3] / 255;
  return `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${Number(a.toFixed(3))})`;
}

function rgb(c) {
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
}

const ACCENTS = {
  utility: [242, 180, 92],
  market: [238, 199, 96],
  weather: [91, 192, 235],
  miot: [99, 211, 166],
  ac: [124, 168, 255],
  lights: [255, 201, 120],
  vacuum: [167, 139, 250],
  feeder_ctl: [255, 159, 178],
  ha_direct: [125, 211, 252],
  monitor: [130, 224, 193]
};

/** 生成渲染层可直接使用的 CSS 变量表。 */
function themeVars(themeName) {
  const base = PALETTES[themeName] || PALETTES.door;
  const p = Object.assign({}, base);
  const surface = composite(p.cardBg, p.bgTop);
  p.textSub = ensureContrast(p.textSub, surface, 6.0);
  p.textMuted = ensureContrast(p.textMuted, surface, 4.8);
  p.ok = ensureContrast(p.ok, surface, 4.8);
  p.warn = ensureContrast(p.warn, surface, 4.8);
  p.crit = ensureContrast(p.crit, surface, 4.8);

  const accentFor = {};
  for (const [id, c] of Object.entries(ACCENTS)) {
    accentFor[id] = rgb(blend(c, [255, 255, 255], 0.16));
  }
  accentFor.default = rgb(blend(p.accent, [255, 255, 255], 0.12));

  return {
    name: p.name,
    dark: p.dark,
    tech: p.tech,
    glass: !!p.glass,
    liquid: !!p.liquid,
    bgTop: rgb(p.bgTop),
    bgBot: rgb(p.bgBot),
    panelBg: rgba([p.bgTop[0], p.bgTop[1], p.bgTop[2], 244]),
    cardBg: rgba(p.cardBg),
    cardBorder: rgba(p.cardBorder),
    surface: rgba([surface[0], surface[1], surface[2], 255]),
    accent: rgb(p.accent),
    accentSoft: rgba([p.accent[0], p.accent[1], p.accent[2], 30]),
    textMain: rgb(p.textMain),
    textSub: rgb(p.textSub),
    textMuted: rgb(p.textMuted),
    trackBg: rgba(p.trackBg),
    ok: rgb(p.ok),
    warn: rgb(p.warn),
    crit: rgb(p.crit),
    accents: accentFor
  };
}

module.exports = { themeVars, PALETTES, contrast, composite };
