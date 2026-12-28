package com.zhashu.zhabao.screensaver;

import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;

/**
 * 统一线性图标体系（企业级 UI 规范：单一网格 / 单一线宽 / 单一端点风格）。
 *
 * <p>规范：
 *  - 24×24 网格，内容留 1.5–2 的安全边距；
 *  - 仅描边（不填充），线宽 1.8 网格单位，随图标实际尺寸等比换算为像素；
 *  - 圆头端点 + 圆角连接，视觉重量一致；
 *  - 颜色由调用方（卡片强调色）决定，不内置品牌色。
 *
 * <p>替换了改造前的「单个汉字字形」方案：汉字字形在不同字体/字号下笔画粗细、
 * 重心都不稳定，且与数字排版混在一起会破坏层级。
 */
final class IconSet {

    private static final Paint P = new Paint(Paint.ANTI_ALIAS_FLAG);
    private static final Path PATH = new Path();

    static {
        P.setStyle(Paint.Style.STROKE);
        P.setStrokeCap(Paint.Cap.ROUND);
        P.setStrokeJoin(Paint.Join.ROUND);
    }

    private IconSet() {
    }

    /**
     * 在 box 内等比居中绘制图标。
     *
     * @param id 卡片 id（utility / market / weather / miot / ac / lights / vacuum / feeder_ctl / ha_direct）
     */
    static void draw(Canvas canvas, String id, RectF box, int color) {
        if (box == null) return;
        float size = Math.min(box.width(), box.height());
        if (size <= 2f) return;
        PATH.reset();
        build(id == null ? "" : id, PATH);
        float k = size / UiTokens.ICON_GRID;
        // 线宽按图标实际尺寸换算（保持 1.8 网格的视觉重量），并设像素下限保证 720p 可见
        float strokePx = Math.max(1.35f, Math.min(2.2f, size * (UiTokens.ICON_STROKE / UiTokens.ICON_GRID)));
        int save = canvas.save();
        canvas.translate(box.centerX() - size / 2f, box.centerY() - size / 2f);
        canvas.scale(k, k);
        P.setColor(color);
        P.setStrokeWidth(strokePx / k);
        canvas.drawPath(PATH, P);
        canvas.restoreToCount(save);
    }

    private static void build(String id, Path p) {
        switch (id) {
            case "utility": // 电：闪电
                p.moveTo(13.4f, 2.6f);
                p.lineTo(5.6f, 13.2f);
                p.lineTo(11.2f, 13.2f);
                p.lineTo(10.2f, 21.4f);
                p.lineTo(18.4f, 10.4f);
                p.lineTo(12.6f, 10.4f);
                p.close();
                break;
            case "market": // 价格：¥
                p.moveTo(6.8f, 3.4f);
                p.lineTo(12f, 10.6f);
                p.lineTo(17.2f, 3.4f);
                p.moveTo(12f, 10.6f);
                p.lineTo(12f, 20.6f);
                p.moveTo(7.2f, 12.8f);
                p.lineTo(16.8f, 12.8f);
                p.moveTo(7.2f, 16.0f);
                p.lineTo(16.8f, 16.0f);
                break;
            case "weather": // 天气：太阳
                p.addCircle(12f, 12f, 4.4f, Path.Direction.CW);
                for (int i = 0; i < 8; i++) {
                    double ang = Math.PI * i / 4.0;
                    float x1 = (float) (12 + Math.cos(ang) * 7.3f);
                    float y1 = (float) (12 + Math.sin(ang) * 7.3f);
                    float x2 = (float) (12 + Math.cos(ang) * 10.1f);
                    float y2 = (float) (12 + Math.sin(ang) * 10.1f);
                    p.moveTo(x1, y1);
                    p.lineTo(x2, y2);
                }
                break;
            case "miot": // 米家/室内：房子
                p.moveTo(2.8f, 10.8f);
                p.lineTo(12f, 3.0f);
                p.lineTo(21.2f, 10.8f);
                p.moveTo(5.4f, 9.4f);
                p.lineTo(5.4f, 20.2f);
                p.lineTo(18.6f, 20.2f);
                p.lineTo(18.6f, 9.4f);
                p.moveTo(9.6f, 20.2f);
                p.lineTo(9.6f, 15.2f);
                p.lineTo(14.4f, 15.2f);
                p.lineTo(14.4f, 20.2f);
                break;
            case "ac": // 空调：雪花
                p.moveTo(12f, 2.4f);
                p.lineTo(12f, 21.6f);
                p.moveTo(3.7f, 7.2f);
                p.lineTo(20.3f, 16.8f);
                p.moveTo(3.7f, 16.8f);
                p.lineTo(20.3f, 7.2f);
                break;
            case "lights": // 灯光：灯泡（灯罩 + 灯座）
                p.moveTo(8.2f, 13.4f);
                p.cubicTo(6.2f, 12.0f, 5.0f, 10.1f, 5.0f, 8.0f);
                p.cubicTo(5.0f, 4.7f, 8.1f, 2.0f, 12.0f, 2.0f);
                p.cubicTo(15.9f, 2.0f, 19.0f, 4.7f, 19.0f, 8.0f);
                p.cubicTo(19.0f, 10.1f, 17.8f, 12.0f, 15.8f, 13.4f);
                p.lineTo(15.8f, 15.6f);
                p.lineTo(8.2f, 15.6f);
                p.close();
                p.moveTo(8.8f, 18.4f);
                p.lineTo(15.2f, 18.4f);
                p.moveTo(10.0f, 21.2f);
                p.lineTo(14.0f, 21.2f);
                break;
            case "vacuum": // 扫地机：机身 + 圆心 + 顶部碰撞条
                p.addCircle(12f, 12.2f, 8.4f, Path.Direction.CW);
                p.addCircle(12f, 12.2f, 2.6f, Path.Direction.CW);
                p.moveTo(6.6f, 6.9f);
                p.lineTo(17.4f, 6.9f);
                break;
            case "feeder_ctl": // 喂食器：碗 + 猫粮
                p.moveTo(3.2f, 10.4f);
                p.lineTo(20.8f, 10.4f);
                p.cubicTo(20.8f, 15.8f, 16.9f, 20.2f, 12f, 20.2f);
                p.cubicTo(7.1f, 20.2f, 3.2f, 15.8f, 3.2f, 10.4f);
                p.close();
                p.addCircle(8.4f, 7.0f, 1.5f, Path.Direction.CW);
                p.addCircle(12.4f, 5.8f, 1.5f, Path.Direction.CW);
                p.addCircle(15.8f, 7.6f, 1.5f, Path.Direction.CW);
                break;
            case "ha_direct": // 智能中枢：芯片
                p.moveTo(9.0f, 6.8f);
                p.lineTo(15.0f, 6.8f);
                p.quadTo(17.2f, 6.8f, 17.2f, 9.0f);
                p.lineTo(17.2f, 15.0f);
                p.quadTo(17.2f, 17.2f, 15.0f, 17.2f);
                p.lineTo(9.0f, 17.2f);
                p.quadTo(6.8f, 17.2f, 6.8f, 15.0f);
                p.lineTo(6.8f, 9.0f);
                p.quadTo(6.8f, 6.8f, 9.0f, 6.8f);
                p.close();
                p.moveTo(10.0f, 3.4f);
                p.lineTo(10.0f, 6.8f);
                p.moveTo(14.0f, 3.4f);
                p.lineTo(14.0f, 6.8f);
                p.moveTo(10.0f, 17.2f);
                p.lineTo(10.0f, 20.6f);
                p.moveTo(14.0f, 17.2f);
                p.lineTo(14.0f, 20.6f);
                p.moveTo(3.4f, 10.0f);
                p.lineTo(6.8f, 10.0f);
                p.moveTo(3.4f, 14.0f);
                p.lineTo(6.8f, 14.0f);
                p.moveTo(17.2f, 10.0f);
                p.lineTo(20.6f, 10.0f);
                p.moveTo(17.2f, 14.0f);
                p.lineTo(20.6f, 14.0f);
                break;
            default: // 兜底：四角星
                p.moveTo(12f, 2.6f);
                p.cubicTo(13.2f, 7.4f, 16.6f, 10.8f, 21.4f, 12f);
                p.cubicTo(16.6f, 13.2f, 13.2f, 16.6f, 12f, 21.4f);
                p.cubicTo(10.8f, 16.6f, 7.4f, 13.2f, 2.6f, 12f);
                p.cubicTo(7.4f, 10.8f, 10.8f, 7.4f, 12f, 2.6f);
                p.close();
                break;
        }
    }
}
