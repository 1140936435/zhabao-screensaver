package com.zhashu.zhabao.screensaver;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.DashPathEffect;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.RadialGradient;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.Typeface;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * 纯原生 Android Canvas 看板渲染器（零 WebView、自动适配任意分辨率）。
 *
 * 视觉参考成熟开源智能家居面板（Mushroom / Halcyon / HA Sections）：
 *  - 近黑渐变底 + 半透明玻璃卡（大圆角、1px 细描边、角落淡色光晕）
 *  - 卡片结构：图标 chip → 标题 → 大数值（数字超大、单位缩小）→ 副行
 *  - 控件卡：上方指标、下方圆角按钮磁贴，强调色随卡片类型变化
 *  - 多页横滑（第 1 页概览 / 第 2 页控制），底部页码点
 *  - 编辑态：卡片虚线描边 + 右下角缩放把手，网格吸附
 */
public final class BoardCanvasRenderer {

    private static final class Palette {
        int bgTop, bgBot;
        int cardBg, cardBorder;
        int accent, textMain, textSub, textMuted;
        int trackBg;
        int okColor, warnColor, critColor;
        boolean dark;
        boolean tech;
    }

    private static Palette palette(String theme) {
        Palette p = new Palette();
        if ("light".equals(theme) || "tech".equals(theme)) {
            // 科技蓝面板（参考 Halcyon / Grafana 深蓝看板 / HA 霓虹主题）：
            // 深海军蓝底 + 细网格 + 青色发光描边与强调色
            p.bgTop = Color.rgb(9, 22, 40);
            p.bgBot = Color.rgb(2, 6, 13);
            p.cardBg = Color.argb(22, 96, 190, 255);
            p.cardBorder = Color.argb(46, 56, 189, 248);
            p.accent = Color.rgb(34, 211, 238);
            p.textMain = Color.rgb(228, 242, 255);
            p.textSub = Color.rgb(152, 184, 212);
            p.textMuted = Color.rgb(96, 128, 158);
            p.trackBg = Color.argb(38, 56, 189, 248);
            p.okColor = Color.rgb(56, 220, 170);
            p.warnColor = Color.rgb(250, 204, 21);
            p.critColor = Color.rgb(248, 113, 113);
            p.dark = true;
            p.tech = true;
        } else if ("oled".equals(theme)) {
            p.bgTop = Color.BLACK;
            p.bgBot = Color.BLACK;
            p.cardBg = Color.rgb(14, 16, 20);
            p.cardBorder = Color.argb(30, 255, 255, 255);
            p.accent = Color.rgb(245, 200, 90);
            p.textMain = Color.rgb(244, 246, 250);
            p.textSub = Color.rgb(180, 188, 202);
            p.textMuted = Color.rgb(118, 127, 142);
            p.trackBg = Color.argb(28, 255, 255, 255);
            p.okColor = Color.rgb(72, 211, 158);
            p.warnColor = Color.rgb(251, 191, 36);
            p.critColor = Color.rgb(248, 113, 113);
            p.dark = true;
        } else {
            // 默认：暗夜玻璃（近黑渐变 + 暖金强调）
            p.bgTop = Color.rgb(19, 21, 26);
            p.bgBot = Color.rgb(8, 9, 12);
            p.cardBg = Color.argb(20, 255, 255, 255);
            p.cardBorder = Color.argb(26, 255, 255, 255);
            p.accent = Color.rgb(233, 199, 124);
            p.textMain = Color.rgb(246, 243, 236);
            p.textSub = Color.rgb(184, 179, 168);
            p.textMuted = Color.rgb(126, 122, 114);
            p.trackBg = Color.argb(30, 255, 255, 255);
            p.okColor = Color.rgb(123, 216, 168);
            p.warnColor = Color.rgb(242, 180, 92);
            p.critColor = Color.rgb(240, 121, 106);
            p.dark = true;
        }
        // 企业级可读性兜底：以「半透明卡片合成到背景」的实际表面色为基准做 WCAG AA 校验。
        // 次级文字 ≥6:1，辅助文字/状态色 ≥4.5:1，避免小字号在暗色卡上糊成一团。
        int surface = UiTokens.composite(p.cardBg, p.bgTop);
        p.textSub = UiTokens.ensureContrast(p.textSub, surface, UiTokens.AA_STRONG);
        p.textMuted = UiTokens.ensureContrast(p.textMuted, surface, UiTokens.AA_TEXT);
        p.okColor = UiTokens.ensureContrast(p.okColor, surface, UiTokens.AA_TEXT);
        p.warnColor = UiTokens.ensureContrast(p.warnColor, surface, UiTokens.AA_TEXT);
        p.critColor = UiTokens.ensureContrast(p.critColor, surface, UiTokens.AA_TEXT);
        return p;
    }

    /** 最近一次绘制的可点击区域：action id → 屏幕坐标（已含翻页偏移）。 */
    public static final Map<String, RectF> ACTION_HITS = new java.util.concurrent.ConcurrentHashMap<>();
    /** 当前页卡片矩形：card id → 屏幕坐标，编辑态命中用。 */
    public static final Map<String, RectF> CARD_HITS = new java.util.concurrent.ConcurrentHashMap<>();
    /** 编辑态卡片网格参数：card id → {page, col, row, col_span, row_span}。 */
    public static final Map<String, int[]> EDIT_SLOTS = new java.util.concurrent.ConcurrentHashMap<>();
    /** 进入编辑态时的布局快照，供「取消」回滚。 */
    private static Map<String, int[]> EDIT_BACKUP = null;
    public static volatile int PAGE_COUNT = 1;
    public static volatile int EDIT_COLS = 4;
    public static volatile int EDIT_ROWS = 4;
    public static volatile boolean editing = false;
    static volatile float CELL_W = 0f, CELL_H = 0f, CELL_GAP = 0f;

    private static final class Slot {
        String id = "";
        int page, col, row, cs = 1, rs = 1;
    }

    private static final class Layout {
        int cols = 4, rows = 4, pages = 1;
        List<Slot> slots = new ArrayList<>();
    }

    public static float headerHeightPx(ConfigStore cfg, int h) {
        if ("none".equals(cfg.headerStyle)) return 0f;
        float factor = "compact".equals(cfg.headerStyle) ? 0.090f : 0.120f;
        float v = Math.max(40f, Math.min(96f, h * factor));
        // 页头高度吸附到 8pt 网格，和卡片间距同一套节奏
        return Math.round(v / 8f) * 8f;
    }

    public static float padPx(int w, int h) {
        float v = Math.max(14f, Math.min(28f, Math.min(w, h) * 0.030f));
        // 环绕边距吸附到 4pt 网格
        return Math.round(v / 4f) * 4f;
    }

    /** 整页实时渲染（编辑态 / 兜底用），一次画完背景、页头、卡片与页码点。 */
    public static void render(Canvas canvas, int w, int h, ConfigStore cfg,
                              List<DataModels.Card> cards, String localIp, int page, float scrollDx) {
        if (w <= 0 || h <= 0) return;
        ACTION_HITS.clear();
        CARD_HITS.clear();
        Palette p = palette(cfg.theme);
        drawBackground(canvas, w, h, p, cfg.theme);

        float pad = padPx(w, h);
        float headerH = headerHeightPx(cfg, h);
        Layout lay = layout(cfg, cards, w, h);
        PAGE_COUNT = Math.max(1, lay.pages);
        if (page < 0) page = 0;
        if (page >= PAGE_COUNT) page = PAGE_COUNT - 1;

        if (headerH > 0) drawHeader(canvas, w, h, pad, headerH, p, cfg, localIp, page);

        if (cards.isEmpty()) {
            float emptySize = UiTokens.type(Math.max(17f, Math.min(w, h) * 0.045f) * cfg.fontScale, UiTokens.root(w, h));
            Paint tp = makeTextPaint(emptySize, p.textMuted, false);
            tp.setTextAlign(Paint.Align.CENTER);
            canvas.drawText("正在加载数据…", w / 2f, h / 2f, tp);
            return;
        }
        int fromPage = editing ? page : Math.max(0, page - 1);
        int toPage = editing ? page : Math.min(PAGE_COUNT - 1, page + 1);
        drawGrid(canvas, w, h, cfg, cards, p, page, scrollDx, fromPage, toPage);

        float dotRoom = editing ? Math.max(56f, h * 0.082f) : Math.max(18f, pad * 1.15f);
        if (PAGE_COUNT > 1 && !editing) {
            drawPageDots(canvas, w, h - pad * 0.55f - dotRoom * 0.45f, p, page, scrollDx, UiTokens.root(w, h));
        }
        if (editing) drawEditDonePill(canvas, w, h, pad, p);
    }

    /** 只画背景（页面位图缓存 / 分页合成时复用）。 */
    public static void drawBackgroundOnly(Canvas canvas, int w, int h, ConfigStore cfg) {
        drawBackground(canvas, w, h, palette(cfg.theme), cfg.theme);
    }

    /** 只画页头与页码点（每帧实时画，保证时间/页码是最新的）。 */
    public static void drawChrome(Canvas canvas, int w, int h, ConfigStore cfg, String localIp, int page) {
        Palette p = palette(cfg.theme);
        float pad = padPx(w, h);
        float headerH = headerHeightPx(cfg, h);
        if (headerH > 0) drawHeader(canvas, w, h, pad, headerH, p, cfg, localIp, page);
        if (PAGE_COUNT > 1 && !editing) {
            float dotRoom = Math.max(18f, pad * 1.15f);
            drawPageDots(canvas, w, h - pad * 0.55f - dotRoom * 0.45f, p, page, 0f, UiTokens.root(w, h));
        }
    }

    /** 把某一页（背景 + 卡片）渲染进位图，同时填充 ACTION_HITS / CARD_HITS 供点击命中。 */
    public static void drawPageToBitmap(Bitmap bmp, ConfigStore cfg, List<DataModels.Card> cards, int page) {
        if (bmp == null || bmp.isRecycled()) return;
        ACTION_HITS.clear();
        CARD_HITS.clear();
        int w = bmp.getWidth();
        int h = bmp.getHeight();
        Palette p = palette(cfg.theme);
        Canvas c = new Canvas(bmp);
        drawBackground(c, w, h, p, cfg.theme);
        Layout lay = layout(cfg, cards, w, h);
        PAGE_COUNT = Math.max(1, lay.pages);
        int pg = Math.max(0, Math.min(PAGE_COUNT - 1, page));
        if (cards.isEmpty()) return;
        drawGrid(c, w, h, cfg, cards, p, pg, 0f, pg, pg);
    }

    /** 画指定页范围的卡片（ox = (q-page)*w + scrollDx），并登记点击区域。 */
    private static void drawGrid(Canvas canvas, int w, int h, ConfigStore cfg, List<DataModels.Card> cards,
                                 Palette p, int page, float scrollDx, int fromPage, int toPage) {
        float pad = padPx(w, h);
        float headerH = headerHeightPx(cfg, h);
        float root = UiTokens.root(w, h);
        float gridTop = headerH > 0 ? headerH + pad * 0.30f : pad;
        float dotRoom;
        if (editing) dotRoom = Math.max(56f, h * 0.082f);
        else if (PAGE_COUNT > 1) dotRoom = Math.max(18f, pad * 1.15f);
        else dotRoom = 0f;
        float gridBottom = h - pad * 0.55f - dotRoom;
        float gridH = gridBottom - gridTop;
        if (gridH < 60f) return;

        Layout lay = layout(cfg, cards, w, h);
        CELL_GAP = UiTokens.space(Math.max(8f, Math.min(18f, pad * 0.62f)), root);
        float cellW = (w - pad * 2f - CELL_GAP * (lay.cols - 1)) / lay.cols;
        float cellH = (gridH - CELL_GAP * (lay.rows - 1)) / lay.rows;
        CELL_W = cellW;
        CELL_H = cellH;

        Map<String, DataModels.Card> byId = new HashMap<>();
        for (DataModels.Card c : cards) byId.put(c.id, c);
        long nowMs = System.currentTimeMillis();

        for (int q = Math.max(0, fromPage); q <= Math.min(PAGE_COUNT - 1, toPage); q++) {
            float ox = (q - page) * (float) w + scrollDx;
            for (Slot s : lay.slots) {
                if (s.page != q) continue;
                DataModels.Card card = byId.get(s.id);
                if (card == null) continue;
                int col = s.col, row = s.row, cs = s.cs, rs = s.rs;
                int[] ov = editing ? EDIT_SLOTS.get(s.id) : null;
                if (ov != null) {
                    col = ov[1];
                    row = ov[2];
                    cs = ov[3];
                    rs = ov[4];
                }
                col = Math.max(0, Math.min(lay.cols - 1, col));
                row = Math.max(0, Math.min(lay.rows - 1, row));
                cs = Math.max(1, Math.min(lay.cols - col, cs));
                rs = Math.max(1, Math.min(lay.rows - row, rs));
                float left = pad + col * (cellW + CELL_GAP) + ox;
                float top = gridTop + row * (cellH + CELL_GAP);
                RectF rect = new RectF(left, top,
                        left + cs * cellW + (cs - 1) * CELL_GAP,
                        top + rs * cellH + (rs - 1) * CELL_GAP);
                int accent = accentFor(card.id, p);
                drawCard(canvas, rect, card, p, nowMs, cfg.fontScale, accent, editing, root);
                if (q == page) CARD_HITS.put(card.id, new RectF(rect));
            }
        }
    }

    /** 编辑态底部的「取消 / 完成」双胶囊。 */
    private static void drawEditDonePill(Canvas canvas, int w, int h, float pad, Palette p) {
        float root = UiTokens.root(w, h);
        float pillW = Math.max(96f, w * 0.082f);
        float pillH = Math.max(44f, Math.min(52f, h * 0.058f));
        float gap = pillH * 0.42f;
        float top = h - pad * 0.45f - pillH;
        RectF done = new RectF(w / 2f + gap / 2f, top, w / 2f + gap / 2f + pillW, top + pillH);
        RectF cancel = new RectF(done.left - gap - pillW, top, done.left - gap, top + pillH);

        canvas.drawRoundRect(cancel, pillH / 2f, pillH / 2f,
                fillPaint(withAlpha(p.cardBg, p.dark ? 120 : 140)));
        canvas.drawRoundRect(cancel, pillH / 2f, pillH / 2f, strokePaint(p.cardBorder, 1.2f));
        Paint cp = makeTextPaint(UiTokens.type(pillH * 0.42f, root), p.textSub, true);
        cp.setTextAlign(Paint.Align.CENTER);
        canvas.drawText("取消", cancel.centerX(), centerBaseline(cp, cancel.centerY()), cp);
        ACTION_HITS.put("edit_cancel", cancel);

        canvas.drawRoundRect(done, pillH / 2f, pillH / 2f, fillPaint(withAlpha(p.accent, 235)));
        float lum = (Color.red(p.accent) * 0.299f + Color.green(p.accent) * 0.587f
                + Color.blue(p.accent) * 0.114f) / 255f;
        int textColor = lum > 0.62f ? Color.rgb(24, 22, 18) : Color.WHITE;
        Paint tp = makeTextPaint(UiTokens.type(pillH * 0.44f, root), textColor, true);
        tp.setTextAlign(Paint.Align.CENTER);
        canvas.drawText("完成", done.centerX(), centerBaseline(tp, done.centerY()), tp);
        ACTION_HITS.put("edit_done", done);
    }

    private static Bitmap bgCache = null;
    private static String bgKey = "";

    /** 背景缓存成位图，翻页动画每帧只做一次 blit，避免反复构建渐变拖慢帧率。 */
    private static void drawBackground(Canvas canvas, int w, int h, Palette p, String theme) {
        String key = theme + "x" + w + "x" + h;
        if (bgCache == null || bgCache.isRecycled() || !key.equals(bgKey)) {
            Bitmap bmp = Bitmap.createBitmap(w + 32, h + 32, Bitmap.Config.ARGB_8888);
            Canvas c = new Canvas(bmp);
            c.translate(16, 16);
            Paint bg = new Paint(Paint.ANTI_ALIAS_FLAG);
            bg.setShader(new LinearGradient(0, 0, 0, h, p.bgTop, p.bgBot, Shader.TileMode.CLAMP));
            c.drawRect(-16, -16, w + 16, h + 16, bg);

            if (p.dark) {
                Paint glow = new Paint(Paint.ANTI_ALIAS_FLAG);
                glow.setShader(new RadialGradient(w * 0.16f, -h * 0.05f, w * 0.72f,
                        withAlpha(p.accent, p.tech ? 34 : 26), Color.TRANSPARENT, Shader.TileMode.CLAMP));
                c.drawRect(-16, -16, w + 16, h * 0.9f, glow);
                Paint glow2 = new Paint(Paint.ANTI_ALIAS_FLAG);
                glow2.setShader(new RadialGradient(w * 0.94f, h * 1.05f, w * 0.55f,
                        withAlpha(p.accent, 12), Color.TRANSPARENT, Shader.TileMode.CLAMP));
                c.drawRect(-16, h * 0.35f, w + 16, h + 16, glow2);
            }

            if (p.tech) {
                Paint grid = new Paint(Paint.ANTI_ALIAS_FLAG);
                grid.setColor(Color.argb(9, 120, 210, 255));
                grid.setStrokeWidth(1f);
                for (float x = 32f; x < w; x += 64f) c.drawLine(x, 0, x, h, grid);
                for (float y = 32f; y < h; y += 64f) c.drawLine(0, y, w, y, grid);

                Paint br = new Paint(Paint.ANTI_ALIAS_FLAG);
                br.setColor(withAlpha(p.accent, 105));
                br.setStrokeWidth(2.4f);
                float m = 12f, L = 26f;
                c.drawLine(m, m, m + L, m, br);
                c.drawLine(m, m, m, m + L, br);
                c.drawLine(w - m, m, w - m - L, m, br);
                c.drawLine(w - m, m, w - m, m + L, br);
                c.drawLine(m, h - m, m + L, h - m, br);
                c.drawLine(m, h - m, m, h - m - L, br);
                c.drawLine(w - m, h - m, w - m - L, h - m, br);
                c.drawLine(w - m, h - m, w - m, h - m - L, br);
            }
            bgCache = bmp;
            bgKey = key;
        }
        canvas.drawBitmap(bgCache, -16, -16, null);
    }

    private static void drawHeader(Canvas canvas, int w, int h, float pad, float headerH, Palette p,
                                   ConfigStore cfg, String localIp, int page) {
        Date now = new Date();
        String timeStr = new SimpleDateFormat("HH:mm", Locale.CHINA).format(now);
        String dateStr = new SimpleDateFormat("MM月dd日 EEEE", Locale.CHINA).format(now);
        float root = UiTokens.root(w, h);

        float timeSize = UiTokens.type(Math.max(26f, headerH * 0.66f), root);
        Paint timePaint = makeTextPaint(timeSize, p.textMain, true);
        float baseY = pad * 0.16f + headerH * 0.66f;
        canvas.drawText(timeStr, pad, baseY, timePaint);
        float timeW = timePaint.measureText(timeStr);

        float x = pad + timeW + pad * 0.62f;
        Paint datePaint = makeTextPaint(UiTokens.type(Math.max(12f, headerH * 0.255f), root), p.textSub, false);
        canvas.drawText(dateStr, x, baseY - headerH * 0.11f, datePaint);
        float dateW = datePaint.measureText(dateStr);

        if (PAGE_COUNT > 1) {
            String name = pageName(page);
            Paint pillText = makeTextPaint(UiTokens.type(Math.max(11f, headerH * 0.235f), root), p.accent, true);
            float pillW = pillText.measureText(name) + headerH * 0.34f;
            float pillH = headerH * 0.34f;
            RectF pill = new RectF(x + dateW + pad * 0.5f, baseY - headerH * 0.32f,
                    x + dateW + pad * 0.5f + pillW, baseY - headerH * 0.32f + pillH);
            Paint pillFill = fillPaint(withAlpha(p.accent, p.dark ? 30 : 26));
            canvas.drawRoundRect(pill, pillH / 2f, pillH / 2f, pillFill);
            pillText.setTextAlign(Paint.Align.CENTER);
            canvas.drawText(name, pill.centerX(), centerBaseline(pillText, pill.centerY()), pillText);
        }

        String tip = "http://" + localIp + ":" + cfg.httpPort;
        Paint tipPaint = makeTextPaint(UiTokens.type(Math.max(10f, headerH * 0.215f), root), p.textMuted, false);
        tipPaint.setTextAlign(Paint.Align.RIGHT);
        canvas.drawText(tip, w - pad, baseY - headerH * 0.13f, tipPaint);

        // 城市 + 主题提示
        Paint cityPaint = makeTextPaint(UiTokens.type(Math.max(10f, headerH * 0.205f), root), p.textMuted, false);
        cityPaint.setTextAlign(Paint.Align.RIGHT);
        canvas.drawText(cfg.city + " · 渣宝中控", w - pad, baseY + headerH * 0.22f, cityPaint);
    }

    private static String pageName(int page) {
        if (page == 0) return "概览";
        if (page == 1) return "控制";
        return "第 " + (page + 1) + " 页";
    }

    private static void drawPageDots(Canvas canvas, int w, float y, Palette p, int page, float scrollDx, float root) {
        int n = PAGE_COUNT;
        float r = Math.max(2.5f, 3f * root);
        float gap = Math.max(10f, 12f * root);
        float half = gap * 0.54f;
        float totalW = (n - 1) * gap;
        float startX = w / 2f - totalW / 2f - scrollDx * 0.08f;
        for (int i = 0; i < n; i++) {
            boolean active = i == page;
            Paint dot = fillPaint(active ? p.accent : withAlpha(p.textMuted, 120));
            if (active) {
                RectF pill = new RectF(startX + i * gap - half, y - r, startX + i * gap + half, y + r);
                canvas.drawRoundRect(pill, r, r, dot);
            } else {
                canvas.drawCircle(startX + i * gap, y, r - 0.4f, dot);
            }
        }
    }

    // ---------------------------------------------------------------- 卡片

    private static void drawCard(Canvas canvas, RectF r, DataModels.Card card, Palette p,
                                 long nowMs, float fs, int accent, boolean editSel, float root) {
        float minSide = Math.min(r.width(), r.height());
        float rad = UiTokens.radius(Math.min(24f, minSide * 0.10f), root);
        float cPad = UiTokens.space(Math.max(12f, Math.min(24f, minSide * 0.075f)), root);

        Paint fill = fillPaint(p.cardBg);
        canvas.drawRoundRect(r, rad, rad, fill);
        canvas.drawRoundRect(r, rad, rad, fillPaint(withAlpha(accent, p.tech ? 9 : (p.dark ? 12 : 8))));

        if (p.tech) {
            // 科技面板：左上角一道强调色短线（HUD 装饰）
            Paint barPaint = strokePaint(withAlpha(accent, 190), Math.max(2f, minSide * 0.012f));
            float barLen = Math.min(r.width() * 0.22f, 96f);
            float barY = r.top + Math.max(2.5f, minSide * 0.015f);
            canvas.drawLine(r.left + cPad, barY, r.left + cPad + barLen, barY, barPaint);
        }

        Paint stroke = strokePaint(editSel ? withAlpha(accent, 225) : p.cardBorder, editSel ? 2f : 1.2f);
        if (editSel) stroke.setPathEffect(new DashPathEffect(new float[]{9f, 6f}, 0f));
        canvas.drawRoundRect(r, rad, rad, stroke);

        // 图标 chip：容器尺寸吸附 4pt 网格，内部图标固定在 24 网格里按比例绘制
        float chip = UiTokens.space(Math.max(24f, Math.min(44f * fs, minSide * 0.19f)), root);
        RectF chipRect = new RectF(r.left + cPad, r.top + cPad, r.left + cPad + chip, r.top + cPad + chip);
        float chipRad = UiTokens.radius(chip * 0.34f, root);
        canvas.drawRoundRect(chipRect, chipRad, chipRad, fillPaint(withAlpha(accent, p.dark ? 34 : 26)));
        float iconInset = chip * 0.24f;
        RectF iconBox = new RectF(chipRect.left + iconInset, chipRect.top + iconInset,
                chipRect.right - iconInset, chipRect.bottom - iconInset);
        IconSet.draw(canvas, card.id, iconBox, p.dark ? lighten(accent, 0.18f) : darken(accent, 0.18f));

        boolean hasSub = card.subtitle != null && !card.subtitle.isEmpty();
        float titleSize = UiTokens.type(Math.max(14f, Math.min(22f, minSide * 0.105f)) * fs, root);
        float titleX = chipRect.right + cPad * 0.72f;
        float titleW = r.right - cPad - titleX;
        Paint titlePaint = makeTextPaint(titleSize, p.textMain, true);
        String title = ellipsize(card.title == null ? "" : card.title, titlePaint, titleW);
        if (hasSub) {
            float subSize = UiTokens.type(titleSize * 0.70f, root);
            float titleBase = chipRect.top + titleSize * 1.02f;
            canvas.drawText(title, titleX, titleBase, titlePaint);
            Paint subPaint = makeTextPaint(subSize, p.textMuted, false);
            String sub = card.isExpired(nowMs) ? (card.subtitle + " · 已过期") : card.subtitle;
            canvas.drawText(ellipsize(sub, subPaint, titleW),
                    titleX, titleBase + subSize * 1.42f, subPaint);
        } else {
            canvas.drawText(title, titleX, centerBaseline(titlePaint, chipRect.centerY()), titlePaint);
        }

        List<DataModels.CardItem> stats = new ArrayList<>();
        List<DataModels.CardItem> btns = new ArrayList<>();
        for (DataModels.CardItem it : card.items) {
            if ("button".equals(it.type)) btns.add(it);
            else stats.add(it);
        }

        float contentTop = chipRect.bottom + UiTokens.space(cPad * 0.65f, root);
        float contentBottom = r.bottom - cPad;
        float contentH = contentBottom - contentTop;
        if (contentH < 18f) return;

        float btnH = 0f;
        boolean onlyButtons = stats.isEmpty();
        if (!btns.isEmpty()) {
            int rowsB = (btns.size() + 2) / 3;
            if (onlyButtons) {
                btnH = Math.min(contentH, 124f * fs * rowsB);
            } else {
                btnH = Math.min(contentH * 0.62f, 96f * fs * rowsB);
            }
        }
        RectF statsArea = new RectF(r.left + cPad, contentTop, r.right - cPad,
                btns.isEmpty() ? contentBottom : contentBottom - btnH - Math.max(12f, cPad * 0.72f));
        if (!stats.isEmpty() && statsArea.height() > 16f) {
            drawStats(canvas, statsArea, stats, p, accent, fs, root);
        }
        if (!btns.isEmpty()) {
            RectF btnArea;
            if (onlyButtons) {
                float top = contentTop + Math.max(0f, (contentH - btnH) / 2f);
                btnArea = new RectF(r.left + cPad, top, r.right - cPad, top + btnH);
            } else {
                btnArea = new RectF(r.left + cPad, contentBottom - btnH, r.right - cPad, contentBottom);
            }
            drawButtons(canvas, btnArea, btns, p, accent, fs, root);
        }

        if (editSel) {
            float hs = Math.max(16f, Math.min(26f, minSide * 0.09f));
            RectF handle = new RectF(r.right - hs - 3f, r.bottom - hs - 3f, r.right - 3f, r.bottom - 3f);
            Paint hp = fillPaint(withAlpha(accent, 235));
            canvas.drawRoundRect(handle, hs * 0.32f, hs * 0.32f, hp);
        }
    }

    private static void drawStats(Canvas canvas, RectF area, List<DataModels.CardItem> stats,
                                  Palette p, int accent, float fs, float root) {
        int n = stats.size();
        if (area.height() < 100f) {
            drawStrip(canvas, area, stats, p, fs, root);
            return;
        }
        if (n >= 3) {
            drawDenseRows(canvas, area, stats, p, accent, fs, root);
            return;
        }
        boolean sideBySide = n == 2 && area.width() > area.height() * 1.55f;
        if (sideBySide) {
            float gapX = area.width() * 0.055f;
            float colW = (area.width() - gapX * (n - 1)) / n;
            // 同一行数值必须同一字号：取两列适配值的较小者，避免并排数字大小不一
            float cap = Math.min(60f * fs, Math.max(18f, area.height() * 0.52f));
            float shared = cap;
            for (int i = 0; i < n; i++) {
                shared = Math.min(shared, fitValueSize(colW, cap, stats.get(i).value, root));
            }
            for (int i = 0; i < n; i++) {
                float left = area.left + i * (colW + gapX);
                drawStatBlock(canvas, new RectF(left, area.top, left + colW, area.bottom),
                        stats.get(i), p, accent, fs, root, shared);
            }
            return;
        }
        float gapY = UiTokens.space(Math.min(12f, area.height() * 0.035f), root);
        float blockH = (area.height() - gapY * (n - 1)) / n;
        for (int i = 0; i < n; i++) {
            float top = area.top + i * (blockH + gapY);
            RectF block = new RectF(area.left, top, area.right, top + blockH);
            if (i > 0) {
                Paint line = strokePaint(p.dark ? Color.argb(18, 255, 255, 255) : Color.argb(14, 0, 0, 0), 1f);
                canvas.drawLine(area.left, top - gapY / 2f, area.right, top - gapY / 2f, line);
            }
            drawStatBlock(canvas, block, stats.get(i), p, accent, fs, root, 0f);
        }
    }

    /** 矮卡片（横向压扁时）：一排「小标签 + 大数值」统计条，不画副行/进度条。 */
    private static void drawStrip(Canvas canvas, RectF area, List<DataModels.CardItem> stats,
                                  Palette p, float fs, float root) {
        int n = stats.size();
        float gapX = area.width() * 0.045f;
        float colW = (area.width() - gapX * (n - 1)) / n;
        float labelSize = UiTokens.type(Math.max(11f, Math.min(15f, area.height() * 0.22f)) * fs, root);
        float labelGap = area.height() > 55f ? 11f : 7f;
        float maxSize = Math.min(48f * fs, Math.max(16f, (area.height() - labelSize - labelGap - 2f) / 0.78f));
        // 同一行数值统一字号
        float shared = maxSize;
        for (int i = 0; i < n; i++) {
            shared = Math.min(shared, fitValueSize(colW, maxSize, stats.get(i).value, root));
        }
        for (int i = 0; i < n; i++) {
            float left = area.left + i * (colW + gapX);
            RectF b = new RectF(left, area.top, left + colW, area.bottom);
            DataModels.CardItem it = stats.get(i);
            Paint lblPaint = makeTextPaint(labelSize, p.textSub, false);
            canvas.drawText(ellipsize(it.label == null ? "" : it.label, lblPaint, colW),
                    b.left, b.top + labelSize * 0.95f, lblPaint);
            drawValue(canvas, b.left, b.top + labelSize + labelGap + shared * 0.78f, it.value,
                    valueColor(it, p), shared);
        }
    }

    /** 3 项以上：紧凑行式（左标签+副行，右大数值），信息密度高且不溢出。 */
    private static void drawDenseRows(Canvas canvas, RectF area, List<DataModels.CardItem> stats,
                                      Palette p, int accent, float fs, float root) {
        int n = stats.size();
        float gapY = UiTokens.space(Math.min(10f, area.height() * 0.02f), root);
        float rowH = (area.height() - gapY * (n - 1)) / n;
        for (int i = 0; i < n; i++) {
            float top = area.top + i * (rowH + gapY);
            RectF row = new RectF(area.left, top, area.right, top + rowH);
            if (i > 0) {
                Paint line = new Paint(Paint.ANTI_ALIAS_FLAG);
                line.setColor(p.dark ? Color.argb(16, 255, 255, 255) : Color.argb(12, 0, 0, 0));
                line.setStrokeWidth(1f);
                canvas.drawLine(row.left, top - gapY / 2f, row.right, top - gapY / 2f, line);
            }
            DataModels.CardItem it = stats.get(i);
            boolean hasSub = it.sub != null && !it.sub.isEmpty();
            float valSize = fitValueSize(row.width() * 0.60f, Math.min(40f * fs, rowH * 0.50f), it.value, root);
            float valW = measureValue(it.value, valSize);
            float labelSize = UiTokens.type(Math.max(11f, Math.min(16f, rowH * 0.19f)) * fs, root);
            float subSize = subSizeOf(labelSize, root);
            float textMaxW = Math.max(40f, row.width() - valW - 12f);

            Paint lblPaint = makeTextPaint(labelSize, p.textSub, false);
            String label = ellipsize(it.label == null ? "" : it.label, lblPaint, textMaxW);
            if (hasSub) {
                float groupH = labelSize + subSize * 1.75f;
                float y0 = row.centerY() - groupH / 2f;
                canvas.drawText(label, row.left, y0 + labelSize * 0.92f, lblPaint);
                Paint subPaint = makeTextPaint(subSize, p.textMuted, false);
                String sub = ellipsize(it.sub, subPaint, textMaxW);
                canvas.drawText(sub, row.left, y0 + labelSize + subSize * 1.55f, subPaint);
            } else {
                canvas.drawText(label, row.left, centerBaseline(lblPaint, row.centerY()), lblPaint);
            }

            Paint valPaint = makeTextPaint(valSize, valueColor(it, p), true);
            drawValue(canvas, row.right - valW, centerBaseline(valPaint, row.centerY()), it.value,
                    valueColor(it, p), valSize);
        }
    }

    private static void drawStatBlock(Canvas canvas, RectF b, DataModels.CardItem it,
                                      Palette p, int accent, float fs, float root, float sharedValueSize) {
        boolean hasSub = it.sub != null && !it.sub.isEmpty();
        float labelSize = UiTokens.type(Math.max(11f, Math.min(16f, b.height() * 0.15f)) * fs, root);
        float subSize = subSizeOf(labelSize, root);
        boolean bar = "progress".equals(it.type) && it.percent >= 0f;
        float barH = bar ? UiTokens.space(Math.min(7f, b.height() * 0.035f), root) : 0f;

        float labelGap = b.height() > 70f ? 11f : 6f;
        float reserved = labelSize + labelGap
                + (hasSub ? subSize * 1.75f : 0f)
                + (bar ? barH + 8f : 0f);
        float maxSize = Math.min(60f * fs, Math.max(18f, (b.height() - reserved) / 0.78f));
        if (sharedValueSize > 0f) maxSize = Math.min(maxSize, sharedValueSize);
        float valueSize = fitValueSize(b.width(), maxSize, it.value, root);

        float groupH = reserved + valueSize * 0.78f - 5f;
        float y0 = b.top + Math.max(0f, (b.height() - groupH) / 2f);

        Paint lblPaint = makeTextPaint(labelSize, p.textSub, false);
        String label = it.label == null ? "" : it.label;
        canvas.drawText(ellipsize(label, lblPaint, b.width()), b.left, y0 + labelSize * 0.94f, lblPaint);

        float baseline = y0 + labelSize + labelGap + valueSize * 0.78f;
        drawValue(canvas, b.left, baseline, it.value, valueColor(it, p), valueSize);

        float cursor = baseline + 4f;
        if (hasSub) {
            Paint subPaint = makeTextPaint(subSize, p.textMuted, false);
            cursor = baseline + subSize * 1.65f;
            canvas.drawText(ellipsize(it.sub, subPaint, b.width()), b.left, cursor, subPaint);
        }
        if (bar) {
            float top = cursor + 8f;
            canvas.drawRoundRect(new RectF(b.left, top, b.right, top + barH), barH / 2f, barH / 2f, fillPaint(p.trackBg));
            float fw = b.width() * (it.percent / 100f);
            if (fw > 1.5f) {
                canvas.drawRoundRect(new RectF(b.left, top, b.left + fw, top + barH), barH / 2f, barH / 2f, fillPaint(accent));
            }
        }
    }

    private static void drawButtons(Canvas canvas, RectF area, List<DataModels.CardItem> btns,
                                    Palette p, int accent, float fs, float root) {
        int n = btns.size();
        int cols = n <= 3 ? n : 3;
        int rows = (n + cols - 1) / cols;
        float gap = UiTokens.space(Math.max(7f, Math.min(14f, area.height() * 0.10f)), root);
        float cw = (area.width() - gap * (cols - 1)) / cols;
        float ch = (area.height() - gap * (rows - 1)) / rows;
        int textColor = p.dark ? lighten(accent, 0.24f) : darken(accent, 0.22f);

        for (int i = 0; i < n; i++) {
            int row = i / cols, col = i % cols;
            float left = area.left + col * (cw + gap);
            float top = area.top + row * (ch + gap);
            RectF tile = new RectF(left, top, left + cw, top + ch);
            float rad = UiTokens.radius(Math.min(18f, tile.height() * 0.30f), root);

            canvas.drawRoundRect(tile, rad, rad, fillPaint(withAlpha(accent, p.dark ? 28 : 18)));
            canvas.drawRoundRect(tile, rad, rad, strokePaint(withAlpha(accent, p.dark ? 74 : 60), 1.2f));

            DataModels.CardItem it = btns.get(i);
            String label = (it.label == null || it.label.isEmpty()) ? "按钮" : it.label;
            float size = UiTokens.type(Math.max(13f, Math.min(tile.height() * 0.36f, tile.width() * 0.17f) * fs), root);
            Paint tp = makeTextPaint(size, textColor, true);
            tp.setTextAlign(Paint.Align.CENTER);
            while (size > 12f && tp.measureText(label) > tile.width() - 16f) {
                size *= 0.94f;
                tp.setTextSize(size);
            }
            canvas.drawText(label, tile.centerX(), centerBaseline(tp, tile.centerY()), tp);

            if (it.action != null && !it.action.isEmpty()) {
                ACTION_HITS.put(it.action, new RectF(tile));
            }
        }
    }

    // ---------------------------------------------------------------- 数值排版

    private static final class ValueParts {
        String pre = "";
        String core = "";
        String suf = "";
    }

    private static final String[] UNITS = {"kWh", "m³", "°C", "%", "W", "g", "元", "度", "天", "级"};

    private static ValueParts splitValue(String raw) {
        ValueParts v = new ValueParts();
        String s = raw == null ? "" : raw.trim();
        if (s.isEmpty()) s = "--";
        if (s.startsWith("¥")) {
            v.pre = "¥";
            s = s.substring(1);
        }
        for (String u : UNITS) {
            if (s.length() > u.length() && s.endsWith(u)) {
                v.suf = u;
                s = s.substring(0, s.length() - u.length());
                break;
            }
        }
        v.core = s;
        return v;
    }

    /** 主数值：先按可用宽高求贴合值，再吸附到数值阶梯（同层级数值字号一致）。 */
    private static float fitValueSize(float maxW, float maxSize, String raw, float root) {
        float size = Math.max(12f, maxSize);
        float w = valueWidth(raw, size);
        if (w > maxW && w > 1f) {
            // 文字宽度与字号严格线性，直接按比例缩放，最多两次修正
            for (int i = 0; i < 2 && w > maxW + 1f; i++) {
                size = Math.max(12f, size * (maxW / w) * 0.98f);
                w = valueWidth(raw, size);
            }
        }
        return UiTokens.metric(size, root);
    }

    /** 副标题/副行字号：始终比标签小一档，保持「标签 > 副行」的层级。 */
    private static float subSizeOf(float labelSize, float root) {
        float s = UiTokens.type(labelSize * 0.80f, root);
        if (s >= labelSize) s = UiTokens.floorStep(labelSize - 0.5f, root, UiTokens.TYPE_SCALE);
        return s;
    }

    private static float valueWidth(String raw, float size) {
        ValueParts v = splitValue(raw);
        Paint main = VP_MAIN;
        main.setTextSize(size);
        float w = main.measureText(v.core);
        if (!v.pre.isEmpty()) {
            main.setTextSize(size * UiTokens.UNIT_PRE_RATIO);
            w += main.measureText(v.pre) + size * 0.02f;
        }
        if (!v.suf.isEmpty()) {
            main.setTextSize(size * UiTokens.UNIT_SUF_RATIO);
            w += main.measureText(v.suf) + size * 0.05f;
        }
        return w;
    }

    private static float measureValue(String raw, float size) {
        return valueWidth(raw, size);
    }

    private static void drawValue(Canvas canvas, float x, float baseline, String raw, int color, float size) {
        ValueParts v = splitValue(raw);
        Paint main = VP_MAIN;
        main.setColor(color);
        main.setTextSize(size);
        float cx = x;
        if (!v.pre.isEmpty()) {
            Paint pre = VP_PRE;
            pre.setColor(color);
            pre.setTextSize(size * UiTokens.UNIT_PRE_RATIO);
            canvas.drawText(v.pre, cx, baseline - size * 0.08f, pre);
            cx += pre.measureText(v.pre) + size * 0.02f;
        }
        canvas.drawText(v.core, cx, baseline, main);
        cx += main.measureText(v.core);
        if (!v.suf.isEmpty()) {
            Paint suf = VP_SUF;
            suf.setColor(color);
            suf.setTextSize(size * UiTokens.UNIT_SUF_RATIO);
            canvas.drawText(v.suf, cx + size * 0.05f, baseline, suf);
        }
    }

    private static int valueColor(DataModels.CardItem it, Palette p) {
        if ("crit".equals(it.level)) return p.critColor;
        if ("warn".equals(it.level)) return p.warnColor;
        if ("muted".equals(it.level)) return p.textMuted;
        return p.textMain;
    }

    // ---------------------------------------------------------------- 布局

    private static Layout layout(ConfigStore cfg, List<DataModels.Card> cards, int w, int h) {
        Layout lay = new Layout();
        List<Slot> parsed = null;
        if (cfg.layoutSlotsJson != null && cfg.layoutSlotsJson.length() > 2) {
            try {
                JSONArray arr = new JSONArray(cfg.layoutSlotsJson);
                if (arr.length() > 0) {
                    parsed = new ArrayList<>();
                    for (int i = 0; i < arr.length(); i++) {
                        JSONObject o = arr.optJSONObject(i);
                        if (o == null) continue;
                        Slot s = new Slot();
                        s.id = o.optString("card_id", "").trim();
                        if (s.id.isEmpty()) s.id = o.optString("id", "").trim();
                        if (s.id.isEmpty()) continue;
                        s.page = Math.max(0, o.optInt("page", 0));
                        s.col = Math.max(0, o.optInt("col", 0));
                        s.row = Math.max(0, o.optInt("row", 0));
                        s.cs = Math.max(1, o.optInt("col_span", 1));
                        s.rs = Math.max(1, o.optInt("row_span", 1));
                        parsed.add(s);
                    }
                }
            } catch (Throwable ignored) {
                parsed = null;
            }
        }
        if (parsed != null && !parsed.isEmpty()) {
            lay.cols = cfg.gridCols > 0 ? cfg.gridCols : 4;
            lay.rows = cfg.gridRows > 0 ? cfg.gridRows : 4;
            int maxPage = 0;
            for (Slot s : parsed) maxPage = Math.max(maxPage, s.page);
            lay.slots = parsed;
            lay.pages = maxPage + 1;
            return lay;
        }

        if (cards.isEmpty()) {
            lay.cols = 1;
            lay.rows = 1;
            lay.pages = 1;
            lay.slots = new ArrayList<>();
            return lay;
        }
        int count = cards.size();
        float ratio = h > 0 ? (float) w / (float) h : 1.7f;
        int cols;
        if (ratio >= 2.2f) cols = Math.min(count, 4);
        else if (ratio >= 1.25f) cols = count <= 2 ? count : Math.min(count, 3);
        else cols = count == 1 ? 1 : 2;
        int rows = (count + cols - 1) / cols;
        lay.cols = cols;
        lay.rows = rows;
        lay.pages = 1;
        lay.slots = new ArrayList<>();
        for (int i = 0; i < count; i++) {
            Slot s = new Slot();
            s.id = cards.get(i).id;
            s.page = 0;
            s.col = i % cols;
            s.row = i / cols;
            s.cs = 1;
            s.rs = 1;
            lay.slots.add(s);
        }
        return lay;
    }

    // ---------------------------------------------------------------- 编辑态接口

    public static void beginEdit(ConfigStore cfg, List<DataModels.Card> cards, int w, int h) {
        Layout lay = layout(cfg, cards, w, h);
        EDIT_SLOTS.clear();
        for (Slot s : lay.slots) {
            EDIT_SLOTS.put(s.id, new int[]{s.page, s.col, s.row, s.cs, s.rs});
        }
        EDIT_BACKUP = new HashMap<>();
        for (Map.Entry<String, int[]> e : EDIT_SLOTS.entrySet()) {
            EDIT_BACKUP.put(e.getKey(), e.getValue().clone());
        }
        EDIT_COLS = lay.cols;
        EDIT_ROWS = lay.rows;
        editing = true;
    }

    /** 「取消」：把布局回滚到进入编辑态时的快照。 */
    public static void cancelEdit() {
        if (EDIT_BACKUP != null) {
            EDIT_SLOTS.clear();
            for (Map.Entry<String, int[]> e : EDIT_BACKUP.entrySet()) {
                EDIT_SLOTS.put(e.getKey(), e.getValue().clone());
            }
        }
        EDIT_BACKUP = null;
        editing = false;
    }

    public static JSONObject exportLayout() {
        JSONObject o = new JSONObject();
        try {
            o.put("grid_cols", EDIT_COLS);
            o.put("grid_rows", EDIT_ROWS);
            JSONArray arr = new JSONArray();
            for (Map.Entry<String, int[]> e : EDIT_SLOTS.entrySet()) {
                int[] v = e.getValue();
                JSONObject s = new JSONObject();
                s.put("card_id", e.getKey());
                s.put("page", v[0]);
                s.put("col", v[1]);
                s.put("row", v[2]);
                s.put("col_span", v[3]);
                s.put("row_span", v[4]);
                arr.put(s);
            }
            o.put("slots", arr);
        } catch (Throwable ignored) {
        }
        return o;
    }

    public static void endEdit() {
        editing = false;
        EDIT_BACKUP = null;
    }

    // ---------------------------------------------------------------- 工具

    private static int accentFor(String id, Palette p) {
        if (id == null) return p.accent;
        switch (id) {
            case "utility":
                return Color.rgb(242, 180, 92);
            case "market":
                return Color.rgb(238, 199, 96);
            case "weather":
                return Color.rgb(91, 192, 235);
            case "miot":
                return Color.rgb(99, 211, 166);
            case "ac":
                return Color.rgb(124, 168, 255);
            case "lights":
                return Color.rgb(255, 201, 120);
            case "vacuum":
                return Color.rgb(167, 139, 250);
            case "feeder_ctl":
                return Color.rgb(255, 159, 178);
            case "ha_direct":
                return Color.rgb(125, 211, 252);
            default:
                return p.accent;
        }
    }

    private static int withAlpha(int color, int alpha) {
        return Color.argb(Math.max(0, Math.min(255, alpha)),
                Color.red(color), Color.green(color), Color.blue(color));
    }

    private static int lighten(int color, float t) {
        return blend(color, Color.WHITE, t);
    }

    private static int darken(int color, float t) {
        return blend(color, Color.BLACK, t);
    }

    private static int blend(int a, int b, float t) {
        float k = Math.max(0f, Math.min(1f, t));
        int ar = Color.red(a), ag = Color.green(a), ab = Color.blue(a);
        int br = Color.red(b), bg = Color.green(b), bb = Color.blue(b);
        return Color.rgb((int) (ar + (br - ar) * k), (int) (ag + (bg - ag) * k), (int) (ab + (bb - ab) * k));
    }

    /** 复用的画笔，避免每帧创建几十个 Paint 触发 GC 抖动。 */
    private static final Paint P_FILL = new Paint(Paint.ANTI_ALIAS_FLAG);
    private static final Paint P_STROKE = new Paint(Paint.ANTI_ALIAS_FLAG);
    private static final Paint P_TEXT = new Paint(Paint.ANTI_ALIAS_FLAG);
    private static final Paint P_TEXT2 = new Paint(Paint.ANTI_ALIAS_FLAG);
    private static final Paint VP_MAIN = new Paint(Paint.ANTI_ALIAS_FLAG);
    private static final Paint VP_PRE = new Paint(Paint.ANTI_ALIAS_FLAG);
    private static final Paint VP_SUF = new Paint(Paint.ANTI_ALIAS_FLAG);

    static {
        VP_MAIN.setTypeface(Typeface.DEFAULT_BOLD);
        VP_PRE.setTypeface(Typeface.DEFAULT_BOLD);
        VP_SUF.setTypeface(Typeface.DEFAULT_BOLD);
    }

    private static Paint fillPaint(int color) {
        P_FILL.setStyle(Paint.Style.FILL);
        P_FILL.setShader(null);
        P_FILL.setPathEffect(null);
        P_FILL.setColor(color);
        return P_FILL;
    }

    private static Paint strokePaint(int color, float width) {
        P_STROKE.setStyle(Paint.Style.STROKE);
        P_STROKE.setShader(null);
        P_STROKE.setPathEffect(null);
        P_STROKE.setColor(color);
        P_STROKE.setStrokeWidth(width);
        return P_STROKE;
    }

    private static Paint makeTextPaint(float size, int color, boolean bold) {
        Paint paint = P_TEXT;
        paint.setStyle(Paint.Style.FILL);
        paint.setColor(color);
        paint.setTextSize(size);
        paint.setTypeface(bold ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT);
        paint.setTextAlign(Paint.Align.LEFT);
        // 小字号在 720p 面板上开亚像素，笔画边缘更干净（企业级可读性要求）
        paint.setSubpixelText(true);
        return paint;
    }

    private static float centerBaseline(Paint paint, float centerY) {
        Paint.FontMetrics fm = paint.getFontMetrics();
        return centerY - (fm.ascent + fm.descent) / 2f;
    }

    private static String ellipsize(String s, Paint paint, float maxWidth) {
        if (s == null) return "";
        if (maxWidth <= 0f) return "";
        float full = paint.measureText(s);
        if (full <= maxWidth) return s;
        String dots = "…";
        float dw = paint.measureText(dots);
        int lo = 0, hi = s.length();
        while (lo < hi) {
            int mid = (lo + hi + 1) / 2;
            if (paint.measureText(s, 0, mid) + dw <= maxWidth) lo = mid;
            else hi = mid - 1;
        }
        return s.substring(0, lo) + dots;
    }
}
