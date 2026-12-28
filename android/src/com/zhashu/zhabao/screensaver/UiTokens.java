package com.zhashu.zhabao.screensaver;

import android.graphics.Color;

/**
 * 设计 token 层（基线规范：Visual Design Foundations / 企业级 UI 规范）。
 *
 * <p>解决的问题：改造前字号、间距、圆角散落在各个绘制方法里，全部是
 * {@code Math.max(13f, Math.min(21f, chip * 0.46f))} 这类随手值，导致
 *  - 同一层级的文字在不同卡片里大小不一致（27px / 31px / 43px 混排）；
 *  - 内边距与间距没有节奏，视觉重心飘；
 *  - 次要文字的对比度不足，小字号下看不清。
 *
 * <p>落地方式：
 *  - 所有基准值以 1280×720 横屏（vivo Y66i A）下的视觉尺寸为准；
 *  - 运行时用 {@link #root(int, int)} 按屏幕短边等比缩放，仍可适配其它分辨率；
 *  - 具体元素先由卡片尺寸推导上限，再用 {@link #type}/{@link #metric} 吸附到
 *    固定阶梯，保证「同层级 = 同字号」。
 */
final class UiTokens {

    /** 设计基准短边（1280×720 横屏）。 */
    static final float REF_MIN_SIDE = 720f;

    /** 文字阶梯（基准 px）：11 起 9 档，覆盖 caption → display。 */
    static final float[] TYPE_SCALE = {11f, 12f, 14f, 16f, 18f, 20f, 24f, 28f, 32f, 40f, 48f, 56f, 64f};

    /** 数值阶梯：指标数字专用，与文字阶梯分离，避免「数值和标签一样大」。 */
    static final float[] METRIC_SCALE = {20f, 24f, 28f, 32f, 40f, 48f, 56f, 64f, 72f, 88f, 104f};

    /** 圆角阶梯。 */
    static final float[] RADIUS_SCALE = {8f, 12f, 16f, 20f, 24f};

    /** 间距主节奏：4pt 网格（8/12/16/24 为主要步进）。 */
    static final float SPACE_UNIT = 4f;
    static final float SPACE_MAX = 32f;

    /** 数值与单位/前缀的比例（单位降级 1–2 档，保证数值是唯一视觉焦点）。 */
    static final float UNIT_PRE_RATIO = 0.52f;
    static final float UNIT_SUF_RATIO = 0.46f;

    /** 图标网格与线宽（24×24 网格、1.8 线宽，与 chip 尺寸无关）。 */
    static final float ICON_GRID = 24f;
    static final float ICON_STROKE = 1.8f;

    /** WCAG AA：正文最小对比度 4.5:1；这里取 4.8 留出抗锯齿渲染余量。 */
    static final double AA_TEXT = 4.8;
    static final double AA_STRONG = 6.0;

    private UiTokens() {
    }

    /** 屏幕缩放基准：1280×720 时为 1.0。 */
    static float root(int w, int h) {
        float min = Math.min(w, h);
        return Math.max(0.65f, Math.min(2.4f, min / REF_MIN_SIDE));
    }

    static float type(float size, float root) {
        return floorStep(size, root, TYPE_SCALE);
    }

    static float metric(float size, float root) {
        return floorStep(size, root, METRIC_SCALE);
    }

    static float radius(float size, float root) {
        return floorStep(size, root, RADIUS_SCALE);
    }

    /** 取不大于 value 的最大阶梯值（阶梯按 root 等比缩放）。 */
    static float floorStep(float value, float root, float[] scale) {
        if (value <= 0f) return scale[0] * root;
        float best = scale[0] * root;
        for (float s : scale) {
            float v = s * root;
            if (v <= value + 0.01f) best = v;
            else break;
        }
        return best;
    }

    /** 吸附到 4pt 间距网格，并限制在 [4, 32]（乘 root）区间。 */
    static float space(float value, float root) {
        float unit = SPACE_UNIT * root;
        float v = Math.round(value / unit) * unit;
        return Math.max(unit, Math.min(SPACE_MAX * root, v));
    }

    // ------------------------------------------------------------ 对比度（WCAG 2.1）

    /** 把带 alpha 的前景色合成到不透明背景上，得到实际看到的颜色。 */
    static int composite(int fg, int bg) {
        float a = Color.alpha(fg) / 255f;
        int r = Math.round(Color.red(fg) * a + Color.red(bg) * (1f - a));
        int g = Math.round(Color.green(fg) * a + Color.green(bg) * (1f - a));
        int b = Math.round(Color.blue(fg) * a + Color.blue(bg) * (1f - a));
        return Color.rgb(r, g, b);
    }

    static double luminance(int color) {
        return 0.2126 * channel(Color.red(color))
                + 0.7152 * channel(Color.green(color))
                + 0.0722 * channel(Color.blue(color));
    }

    private static double channel(int c) {
        double s = c / 255.0;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    }

    static double contrast(int fg, int bg) {
        double a = luminance(fg);
        double b = luminance(bg);
        double hi = Math.max(a, b);
        double lo = Math.min(a, b);
        return (hi + 0.05) / (lo + 0.05);
    }

    /** 不达标时沿背景反方向逐步提亮/压暗，直到满足 target（最多 50 步）。 */
    static int ensureContrast(int fg, int bg, double target) {
        if (contrast(fg, bg) >= target) return fg;
        boolean lighten = luminance(bg) < 0.5;
        for (int i = 1; i <= 50; i++) {
            int c = blend(fg, lighten ? Color.WHITE : Color.BLACK, i * 0.02f);
            if (contrast(c, bg) >= target) return c;
        }
        return lighten ? Color.WHITE : Color.BLACK;
    }

    static int blend(int a, int b, float t) {
        float k = Math.max(0f, Math.min(1f, t));
        return Color.rgb(
                Math.round(Color.red(a) + (Color.red(b) - Color.red(a)) * k),
                Math.round(Color.green(a) + (Color.green(b) - Color.green(a)) * k),
                Math.round(Color.blue(a) + (Color.blue(b) - Color.blue(a)) * k));
    }
}
