package com.zhashu.zhabao.screensaver;

import android.animation.Animator;
import android.animation.AnimatorListenerAdapter;
import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Rect;
import android.graphics.RectF;
import android.os.Handler;
import android.os.Looper;
import android.view.MotionEvent;
import android.view.VelocityTracker;
import android.view.View;
import android.view.animation.DecelerateInterpolator;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 零 WebView 纯原生看板视图。
 * 支持：单机 Canvas 实时绘制 & 远程拉图；多页横滑；长按进入编辑态拖动卡片。
 */
public final class BoardView extends View implements DataModels.Listener {
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private ExecutorService imgExec = Executors.newSingleThreadExecutor();
    private volatile Bitmap remoteBitmap;
    /** 远程图贴图目标矩形：复用同一个 Rect，避免每帧 new。 */
    private final Rect drawDstRect = new Rect();
    private volatile String cachedLocalIp = "127.0.0.1";
    private final Runnable clockTicker = new Runnable() {
        @Override
        public void run() {
            invalidate();
            ConfigStore cfg = ConfigStore.get(getContext());
            if ("remote_image".equals(cfg.renderMode) && cfg.remoteImageUrl != null && !cfg.remoteImageUrl.isEmpty()) {
                fetchRemoteImage(cfg.remoteImageUrl);
            }
            mainHandler.postDelayed(this, 30000L);
        }
    };

    /**
     * 防烧屏：整屏像素微位移（8 个方向循环，幅度 ≤2px）+ 亮度呼吸（叠加 0~6% 半透明黑）。
     * 每 60 秒推进一格，静态画面不会长期点亮同一批像素；位移量小到肉眼几乎无感。
     */
    private static final int[][] BURN_SHIFT = {
            {0, 0}, {2, 1}, {3, 0}, {2, -1}, {0, -2}, {-2, -1}, {-3, 0}, {-2, 1}
    };
    private int burnShiftIndex = 0;
    private int burnDimAlpha = 0;
    private final Runnable burnTicker = new Runnable() {
        @Override
        public void run() {
            burnShiftIndex = (burnShiftIndex + 1) % BURN_SHIFT.length;
            burnDimAlpha = (burnShiftIndex % 4) * 3;
            invalidate();
            mainHandler.postDelayed(this, 60000L);
        }
    };

    // ---- 翻页状态 ----
    private int currentPage = 0;
    private float scrollDx = 0f;
    private boolean swiping = false;
    private ValueAnimator pageAnim = null;
    private VelocityTracker velocityTracker = null;
    private float lastVelocityX = 0f;

    // ---- 页面位图缓存（滑动时直接贴图，不重新排版绘制） ----
    private Bitmap[] pageBmps = null;
    private boolean[] pageValid = null;
    private Map<String, RectF>[] pageActions = null;
    private Map<String, RectF>[] pageCards = null;
    private String pageBmpKey = "";
    private int pageBmpW = 0;
    private int pageBmpH = 0;
    private int dataStamp = 0;

    // ---- 触摸状态 ----
    private float downX = 0f, downY = 0f;
    private long downMs = 0L;
    private boolean longPressed = false;
    private boolean movedEnough = false;
    private long buttonDebounceMs = 0L;
    /** 每个动作最近一次触发时间：冷却期内忽略重复点击，避免设备重复执行（放粮类动作尤甚）。 */
    private final Map<String, Long> actionStamp = new HashMap<>();

    // ---- 编辑态 ----
    private String dragCardId = null;
    private boolean resizing = false;
    private int[] dragStartSlot = null;
    private float dragStartX = 0f, dragStartY = 0f;
    private boolean pendingExitEdit = false;

    private final Runnable longPressTask = new Runnable() {
        @Override
        public void run() {
            longPressed = true;
            if (BoardCanvasRenderer.editing) {
                saveAndExitEdit();
                return;
            }
            float w = getWidth(), h = getHeight();
            if (downX <= w * 0.34f && downY <= h * 0.16f) {
                toggleTheme();
                return;
            }
            if (downX >= w * 0.58f && downY <= h * 0.16f) {
                openDreamSettings();
                return;
            }
            enterEditMode();
        }
    };

    public BoardView(Context context) {
        super(context);
        setKeepScreenOn(true);
    }

    @Override
    protected void onAttachedToWindow() {
        super.onAttachedToWindow();
        if (imgExec.isShutdown()) imgExec = Executors.newSingleThreadExecutor();
        DataModels.Repository.get().addListener(this);
        imgExec.execute(new Runnable() {
            @Override
            public void run() {
                cachedLocalIp = LocalHttpServer.getLocalIpv4();
                postInvalidate();
            }
        });
        mainHandler.removeCallbacks(clockTicker);
        mainHandler.post(clockTicker);
        mainHandler.removeCallbacks(burnTicker);
        mainHandler.postDelayed(burnTicker, 60000L);
    }

    @Override
    protected void onDetachedFromWindow() {
        super.onDetachedFromWindow();
        DataModels.Repository.get().removeListener(this);
        mainHandler.removeCallbacks(clockTicker);
        mainHandler.removeCallbacks(burnTicker);
        mainHandler.removeCallbacks(longPressTask);
        if (neighborBuildTask != null) {
            mainHandler.removeCallbacks(neighborBuildTask);
            neighborBuildTask = null;
        }
        cancelPageAnim();
        if (velocityTracker != null) {
            velocityTracker.recycle();
            velocityTracker = null;
        }
        BoardCanvasRenderer.endEdit();
        BoardCanvasRenderer.releaseBackgroundCache();
        resetPageBitmaps();
        // 单线程池不会自己退出：DreamService 每次屏保都会新建一个 BoardView，
        // 不关掉就会不断累积常驻线程（长期 7×24 运行的内存隐患）。
        imgExec.shutdownNow();
        if (remoteBitmap != null && !remoteBitmap.isRecycled()) {
            remoteBitmap.recycle();
            remoteBitmap = null;
        }
    }

    @Override
    public void onBoardUpdated() {
        dataStamp++;
        postInvalidate();
    }

    // ------------------------------------------------------------ 页面位图缓存

    private void resetPageBitmaps() {
        if (pageBmps != null) {
            for (Bitmap b : pageBmps) {
                if (b != null && !b.isRecycled()) b.recycle();
            }
        }
        pageBmps = null;
        pageValid = null;
        pageActions = null;
        pageCards = null;
        pageBmpKey = "";
    }

    @SuppressWarnings("unchecked")
    private void ensurePageBitmaps(ConfigStore cfg, int w, int h) {
        String key = cfg.theme + "|" + cfg.layoutSlotsJson + "|" + cfg.gridCols + "x" + cfg.gridRows
                + "|" + cfg.fontScale + "|" + cfg.headerStyle + "|" + w + "x" + h + "|" + dataStamp;
        if (pageBmps == null || pageBmpW != w || pageBmpH != h) {
            resetPageBitmaps();
            pageBmps = new Bitmap[12];
            pageValid = new boolean[12];
            pageActions = new Map[12];
            pageCards = new Map[12];
            pageBmpKey = key;
            pageBmpW = w;
            pageBmpH = h;
        } else if (!key.equals(pageBmpKey)) {
            // 主题/布局/数据变化：内容作废但位图继续复用。
            // 原来每次都 recycle + 重新分配 3 张全屏位图（1080p 约 24MB），数据刷新一次就抖一次。
            pageBmpKey = key;
            java.util.Arrays.fill(pageValid, false);
        }
        int cur = currentPage;
        if (cur < 0) cur = 0;
        if (cur >= pageBmps.length) return;
        // 当前页必须立即就绪；相邻页延后 120ms 再建，避免数据刷新时整屏卡一帧
        // 卡片快照只在真的需要重建时才取，避免每帧都 snapshotAll + 排序
        if (!pageValid[cur]) buildPage(cur, cfg, DataModels.Repository.get().snapshotAll(), w, h);
        scheduleNeighborBuild();
    }

    private void ensurePageReady(ConfigStore cfg, int page, int w, int h) {
        if (pageBmps == null || page < 0 || page >= pageBmps.length) return;
        if (!pageValid[page]) {
            buildPage(page, cfg, DataModels.Repository.get().snapshotAll(), w, h);
        }
    }

    private Runnable neighborBuildTask = null;

    private void scheduleNeighborBuild() {
        if (swiping || pageAnim != null) return;   // 翻页动画中不重建，避免动画中途换图
        if (neighborBuildTask != null) return;
        neighborBuildTask = new Runnable() {
            @Override
            public void run() {
                neighborBuildTask = null;
                if (swiping || pageAnim != null || pageBmps == null) return;
                int cur = currentPage;
                int pc = Math.min(BoardCanvasRenderer.PAGE_COUNT, pageBmps.length);
                ConfigStore cfg = ConfigStore.get(getContext());
                List<DataModels.Card> cards = DataModels.Repository.get().snapshotAll();
                for (int q = Math.max(0, cur - 1); q <= Math.min(pc - 1, cur + 1); q++) {
                    if (!pageValid[q]) buildPage(q, cfg, cards, getWidth(), getHeight());
                }
                invalidate();
            }
        };
        mainHandler.postDelayed(neighborBuildTask, 120L);
    }

    private void buildPage(int page, ConfigStore cfg, List<DataModels.Card> cards, int w, int h) {
        try {
            Bitmap b = pageBmps[page];
            if (b == null || b.isRecycled() || b.getWidth() != w || b.getHeight() != h) {
                b = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
                pageBmps[page] = b;
            } else {
                b.eraseColor(Color.TRANSPARENT);
            }
            BoardCanvasRenderer.drawPageToBitmap(b, cfg, cards, page);
            if (pageActions[page] == null) pageActions[page] = new java.util.HashMap<>();
            else pageActions[page].clear();
            pageActions[page].putAll(BoardCanvasRenderer.ACTION_HITS);
            if (pageCards[page] == null) pageCards[page] = new java.util.HashMap<>();
            else pageCards[page].clear();
            pageCards[page].putAll(BoardCanvasRenderer.CARD_HITS);
            pageValid[page] = true;
        } catch (Throwable ignored) {
        }
    }

    @Override
    public boolean onTouchEvent(MotionEvent event) {
        int action = event.getActionMasked();
        float x = event.getX();
        float y = event.getY();

        if (action == MotionEvent.ACTION_DOWN) {
            cancelPageAnim();
            downX = x;
            downY = y;
            downMs = System.currentTimeMillis();
            longPressed = false;
            movedEnough = false;
            swiping = false;
            lastVelocityX = 0f;
            if (velocityTracker == null) velocityTracker = VelocityTracker.obtain();
            else velocityTracker.clear();
            velocityTracker.addMovement(event);
            if (BoardCanvasRenderer.editing) onDownEdit(x, y);
            mainHandler.postDelayed(longPressTask, 640L);
            return true;
        }

        if (velocityTracker != null) velocityTracker.addMovement(event);

        if (action == MotionEvent.ACTION_MOVE) {
            float dx = x - downX;
            float dy = y - downY;
            if (!movedEnough && (Math.abs(dx) > 16f || Math.abs(dy) > 16f)) {
                movedEnough = true;
                mainHandler.removeCallbacks(longPressTask);
            }
            if (BoardCanvasRenderer.editing) {
                onMoveEdit(x, y);
                return true;
            }
            if (!swiping && Math.abs(dx) > 18f && Math.abs(dx) > Math.abs(dy) * 1.3f
                    && BoardCanvasRenderer.PAGE_COUNT > 1) {
                swiping = true;
                mainHandler.removeCallbacks(longPressTask);
                // 开始滑动前把目标页位图补齐，保证手指拖过去就已有画面（不会闪空白）
                int w = getWidth(), h = getHeight();
                ConfigStore cfg = ConfigStore.get(getContext());
                ensurePageBitmaps(cfg, w, h);
                ensurePageReady(cfg, dx < 0 ? currentPage + 1 : currentPage - 1, w, h);
            }
            if (swiping) {
                boolean atFirst = currentPage <= 0 && dx > 0;
                boolean atLast = currentPage >= BoardCanvasRenderer.PAGE_COUNT - 1 && dx < 0;
                scrollDx = (atFirst || atLast) ? dx * 0.30f : dx;
                invalidate();
            }
            return true;
        }

        mainHandler.removeCallbacks(longPressTask);

        if (action == MotionEvent.ACTION_UP) {
            if (velocityTracker != null) {
                velocityTracker.computeCurrentVelocity(1000);
                lastVelocityX = velocityTracker.getXVelocity();
                velocityTracker.recycle();
                velocityTracker = null;
            }
            if (BoardCanvasRenderer.editing) {
                onUpEdit(x, y);
                return true;
            }
            if (swiping) {
                snapPage(true);
                return true;
            }
            // 极快的甩动可能只来了 DOWN/UP，没有 MOVE：按位移补判翻页，避免被当成点击误触卡片按钮
            float totalDx = x - downX;
            if (Math.abs(totalDx) > Math.max(48f, getWidth() * 0.10f)
                    && Math.abs(totalDx) > Math.abs(y - downY) * 1.2f
                    && BoardCanvasRenderer.PAGE_COUNT > 1) {
                scrollDx = totalDx;
                snapPage(true);
                return true;
            }
            if (longPressed) return true;
            if (System.currentTimeMillis() - downMs < 700L) handleTap(x, y);
            return true;
        }

        if (action == MotionEvent.ACTION_CANCEL) {
            if (velocityTracker != null) {
                velocityTracker.recycle();
                velocityTracker = null;
            }
            if (BoardCanvasRenderer.editing) {
                dragCardId = null;
                dragStartSlot = null;
            } else if (swiping) {
                snapPage(false);
            }
            return true;
        }
        return true;
    }

    private void handleTap(float x, float y) {
        int[] shift = BURN_SHIFT[burnShiftIndex];
        float bx = x - shift[0];
        float by = y - shift[1];
        for (Map.Entry<String, RectF> e : BoardCanvasRenderer.ACTION_HITS.entrySet()) {
            if (e.getValue().contains(bx, by)) {
                long now = System.currentTimeMillis();
                if (now - buttonDebounceMs < 600L) return;
                Long last = actionStamp.get(e.getKey());
                if (last != null && now - last < 2000L) return;   // 同一动作 2s 冷却
                buttonDebounceMs = now;
                actionStamp.put(e.getKey(), now);
                triggerAction(e.getKey());
                return;
            }
        }
    }

    // ------------------------------------------------------------ 翻页

    private void cancelPageAnim() {
        if (pageAnim != null) {
            pageAnim.cancel();
            pageAnim = null;
            // 手指中途按下：按当前进度就近落位，避免内容跳动
            if (Math.abs(scrollDx) > getWidth() * 0.45f) {
                int step = scrollDx > 0 ? -1 : 1;
                currentPage = Math.max(0, Math.min(BoardCanvasRenderer.PAGE_COUNT - 1, currentPage + step));
            }
            scrollDx = 0f;
            swiping = false;
            invalidate();
        }
    }

    private void snapPage(boolean fling) {
        int pages = BoardCanvasRenderer.PAGE_COUNT;
        float w = getWidth();
        int target = currentPage;
        float threshold = w * 0.16f;
        if (fling && Math.abs(lastVelocityX) > 700f) {
            if (lastVelocityX < 0 && currentPage < pages - 1) target = currentPage + 1;
            else if (lastVelocityX > 0 && currentPage > 0) target = currentPage - 1;
        }
        if (target == currentPage) {
            if (scrollDx < -threshold && currentPage < pages - 1) target = currentPage + 1;
            else if (scrollDx > threshold && currentPage > 0) target = currentPage - 1;
        }
        float end = (target - currentPage) * w;
        float start = scrollDx;
        if (Math.abs(end - start) < 1f) {
            scrollDx = 0f;
            swiping = false;
            invalidate();
            return;
        }
        final float from = start;
        final float to = end;
        final int targetPage = target;
        final float distance = Math.min(1f, Math.abs(to - from) / Math.max(1f, w));
        int duration = (int) (170f + 170f * distance);
        cancelPageAnim();
        pageAnim = ValueAnimator.ofFloat(0f, 1f);
        pageAnim.setDuration(duration);
        pageAnim.setInterpolator(new DecelerateInterpolator(1.7f));
        pageAnim.addUpdateListener(new ValueAnimator.AnimatorUpdateListener() {
            @Override
            public void onAnimationUpdate(ValueAnimator anim) {
                scrollDx = from + (to - from) * anim.getAnimatedFraction();
                invalidate();
            }
        });
        pageAnim.addListener(new AnimatorListenerAdapter() {
            private boolean cancelled = false;

            @Override
            public void onAnimationCancel(Animator anim) {
                cancelled = true;
            }

            @Override
            public void onAnimationEnd(Animator anim) {
                if (cancelled) return;
                currentPage = targetPage;
                scrollDx = 0f;
                swiping = false;
                pageAnim = null;
                invalidate();
            }
        });
        pageAnim.start();
    }

    // ------------------------------------------------------------ 编辑态

    private void enterEditMode() {
        ConfigStore cfg = ConfigStore.get(getContext());
        List<DataModels.Card> cards = DataModels.Repository.get().snapshotAll();
        BoardCanvasRenderer.beginEdit(cfg, cards, getWidth(), getHeight());
        scrollDx = 0f;
        // 长按进入编辑态时手指仍按在屏上，抬起会走 ACTION_UP 分支；
        // 这里必须清掉上一轮遗留的「点空白退出」标记，否则一松手就立刻退出编辑态。
        pendingExitEdit = false;
        dragCardId = null;
        dragStartSlot = null;
        invalidate();
        toast("编辑模式：拖动卡片移动 · 右下角方块调大小 · 点「完成」退出");
    }

    private Map.Entry<String, RectF> cardHitAt(float x, float y) {
        int[] shift = BURN_SHIFT[burnShiftIndex];
        float bx = x - shift[0];
        float by = y - shift[1];
        for (Map.Entry<String, RectF> e : BoardCanvasRenderer.CARD_HITS.entrySet()) {
            if (e.getValue().contains(bx, by)) return e;
        }
        return null;
    }

    private void onDownEdit(float x, float y) {
        dragCardId = null;
        dragStartSlot = null;
        pendingExitEdit = false;
        Map.Entry<String, RectF> hit = cardHitAt(x, y);
        if (hit == null) {
            pendingExitEdit = true;
            return;
        }
        dragCardId = hit.getKey();
        int[] slot = BoardCanvasRenderer.EDIT_SLOTS.get(dragCardId);
        dragStartSlot = slot != null ? slot : new int[]{currentPage, 0, 0, 1, 1};
        dragStartX = x;
        dragStartY = y;
        int[] shift = BURN_SHIFT[burnShiftIndex];
        RectF r = hit.getValue();
        resizing = (x - shift[0]) >= r.right - 44f && (y - shift[1]) >= r.bottom - 44f;
    }

    private void onMoveEdit(float x, float y) {
        if (dragCardId == null || dragStartSlot == null) return;
        float cw = BoardCanvasRenderer.CELL_W + BoardCanvasRenderer.CELL_GAP;
        float ch = BoardCanvasRenderer.CELL_H + BoardCanvasRenderer.CELL_GAP;
        if (cw <= 1f || ch <= 1f) return;
        int dCol = Math.round((x - dragStartX) / cw);
        int dRow = Math.round((y - dragStartY) / ch);
        int[] v = dragStartSlot;
        int col, row, cs, rs;
        if (resizing) {
            col = v[1];
            row = v[2];
            cs = Math.max(1, Math.min(BoardCanvasRenderer.EDIT_COLS - col, v[3] + dCol));
            rs = Math.max(1, Math.min(BoardCanvasRenderer.EDIT_ROWS - row, v[4] + dRow));
        } else {
            cs = v[3];
            rs = v[4];
            col = Math.max(0, Math.min(BoardCanvasRenderer.EDIT_COLS - cs, v[1] + dCol));
            row = Math.max(0, Math.min(BoardCanvasRenderer.EDIT_ROWS - rs, v[2] + dRow));
        }
        int[] cur = BoardCanvasRenderer.EDIT_SLOTS.get(dragCardId);
        if (cur != null && cur[1] == col && cur[2] == row && cur[3] == cs && cur[4] == rs) return;
        BoardCanvasRenderer.EDIT_SLOTS.put(dragCardId, new int[]{v[0], col, row, cs, rs});
        invalidate();
    }

    private void onUpEdit(float x, float y) {
        if (!movedEnough && hitEditCancel(x, y)) {
            cancelEditMode();
            return;
        }
        if (!movedEnough && hitEditDone(x, y)) {
            saveAndExitEdit();
            return;
        }
        if (dragCardId != null) {
            resolveCollision(dragCardId);
            dragCardId = null;
            dragStartSlot = null;
            // 拖动过程中只改内存布局，点「完成」才落盘，这样「取消」才能真正回滚
            invalidate();
            return;
        }
        if (pendingExitEdit && !movedEnough) {
            saveAndExitEdit();
        }
    }

    /** 落位后如与同页别的卡片重叠：尺寸放得下就把它挪到拖动前的原位（等价交换），否则回弹。 */
    private void resolveCollision(String cardId) {
        int[] orig = dragStartSlot;
        for (int pass = 0; pass < 3; pass++) {
            int[] cur = BoardCanvasRenderer.EDIT_SLOTS.get(cardId);
            if (cur == null) return;
            String otherId = null;
            for (Map.Entry<String, int[]> e : BoardCanvasRenderer.EDIT_SLOTS.entrySet()) {
                if (e.getKey().equals(cardId)) continue;
                int[] s = e.getValue();
                if (s[0] != cur[0]) continue;
                if (overlaps(cur, s)) {
                    otherId = e.getKey();
                    break;
                }
            }
            if (otherId == null) return;
            int[] o = BoardCanvasRenderer.EDIT_SLOTS.get(otherId);
            if (o == null) return;
            if (orig != null && o[3] <= orig[3] && o[4] <= orig[4]) {
                BoardCanvasRenderer.EDIT_SLOTS.put(otherId,
                        new int[]{o[0], orig[1], orig[2], o[3], o[4]});
            } else if (orig != null) {
                BoardCanvasRenderer.EDIT_SLOTS.put(cardId, orig.clone());
                return;
            } else {
                return;
            }
        }
    }

    private static boolean overlaps(int[] a, int[] b) {
        return a[1] < b[1] + b[3] && b[1] < a[1] + a[3]
                && a[2] < b[2] + b[4] && b[2] < a[2] + a[4];
    }

    /** 编辑态底部的「完成」胶囊；ACTION_HITS 里登记的是未叠加防烧屏偏移的坐标。 */
    private boolean hitEditDone(float x, float y) {
        return hitAction("edit_done", x, y);
    }

    private boolean hitEditCancel(float x, float y) {
        return hitAction("edit_cancel", x, y);
    }

    private boolean hitAction(String id, float x, float y) {
        RectF r = BoardCanvasRenderer.ACTION_HITS.get(id);
        if (r == null) return false;
        int[] shift = BURN_SHIFT[burnShiftIndex];
        return r.contains(x - shift[0], y - shift[1]);
    }

    private void cancelEditMode() {
        pendingExitEdit = false;
        dragCardId = null;
        dragStartSlot = null;
        BoardCanvasRenderer.cancelEdit();
        resetPageBitmaps();
        invalidate();
        toast("已取消，布局未保存");
    }

    private void saveAndExitEdit() {
        saveLayout();
        pendingExitEdit = false;
        BoardCanvasRenderer.endEdit();
        invalidate();
        toast("布局已保存");
    }

    private void saveLayout() {
        JSONObject lay = BoardCanvasRenderer.exportLayout();
        ConfigStore cfg = ConfigStore.get(getContext());
        cfg.gridCols = lay.optInt("grid_cols", 4);
        cfg.gridRows = lay.optInt("grid_rows", 4);
        JSONArray slots = lay.optJSONArray("slots");
        cfg.layoutSlotsJson = slots != null ? slots.toString() : "[]";
        cfg.save(getContext());
        DataModels.Repository.get().notifyChanged();
        pushLayoutToNas(lay);
    }

    /** 静默把布局回传给 NAS，保证网页编辑器和屏幕一致。 */
    private void pushLayoutToNas(final JSONObject lay) {
        final ConfigStore cfg = ConfigStore.get(getContext());
        String base = cfg.dataSourceUrl == null ? "" : cfg.dataSourceUrl.trim();
        if (base.isEmpty()) return;
        if (base.endsWith("/")) base = base.substring(0, base.length() - 1);
        final String url = base + "/zhabao/device/layout";
        final String body = lay.toString();
        imgExec.execute(new Runnable() {
            @Override
            public void run() {
                HttpURLConnection conn = null;
                try {
                    conn = (HttpURLConnection) new URL(url).openConnection();
                    conn.setRequestMethod("POST");
                    conn.setConnectTimeout(5000);
                    conn.setReadTimeout(8000);
                    conn.setDoOutput(true);
                    conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                    conn.getOutputStream().write(body.getBytes(java.nio.charset.StandardCharsets.UTF_8));
                    conn.getInputStream().close();
                } catch (Throwable ignored) {
                } finally {
                    if (conn != null) conn.disconnect();
                }
            }
        });
    }

    // ------------------------------------------------------------ 主题 / 动作

    private void toggleTheme() {
        ConfigStore cfg = ConfigStore.get(getContext());
        String next;
        if ("door".equals(cfg.theme)) next = "light";
        else if ("light".equals(cfg.theme)) next = "oled";
        else next = "door";
        applyTheme(next);
    }

    private void applyTheme(String theme) {
        ConfigStore cfg = ConfigStore.get(getContext());
        cfg.theme = theme;
        cfg.save(getContext());
        DataModels.Repository.get().notifyChanged();
        String name = "door".equals(theme) ? "暗夜玻璃"
                : ("light".equals(theme) || "tech".equals(theme) ? "科技蓝" : "纯黑护眼");
        toast("已切换主题：" + name);
        postInvalidate();
    }

    private void openDreamSettings() {
        try {
            android.content.Intent i = new android.content.Intent(
                    android.provider.Settings.ACTION_DREAM_SETTINGS);
            i.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
        } catch (Throwable e) {
            toast("当前系统不支持屏保设置，可直接保持本页常亮");
        }
    }

    private void toast(String msg) {
        android.widget.Toast.makeText(getContext(), msg, android.widget.Toast.LENGTH_SHORT).show();
    }

    private void triggerAction(final String actionId) {
        if ("sys_light".equals(actionId)) { applyTheme("light"); return; }
        if ("sys_door".equals(actionId)) { applyTheme("door"); return; }
        if ("sys_dream".equals(actionId)) { openDreamSettings(); return; }
        final ConfigStore cfg = ConfigStore.get(getContext());
        String base = cfg.dataSourceUrl == null ? "" : cfg.dataSourceUrl.trim();
        if (base.isEmpty()) return;
        if (base.endsWith("/")) base = base.substring(0, base.length() - 1);
        final String url = base + "/zhabao/action";
        imgExec.execute(new Runnable() {
            @Override
            public void run() {
                HttpURLConnection conn = null;
                try {
                    conn = (HttpURLConnection) new URL(url).openConnection();
                    conn.setRequestMethod("POST");
                    conn.setConnectTimeout(6000);
                    conn.setReadTimeout(12000);
                    conn.setDoOutput(true);
                    conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                    byte[] body = ("{\"id\":\"" + actionId + "\"}")
                            .getBytes(java.nio.charset.StandardCharsets.UTF_8);
                    conn.getOutputStream().write(body);
                    conn.getInputStream().close();
                    // 动作成功后立刻拉一次最新数据，设定温度/用电量不必等轮询
                    DataFetcher.refreshDataSourceNow(getContext());
                } catch (Throwable ignored) {
                } finally {
                    if (conn != null) conn.disconnect();
                }
            }
        });
    }

    private void fetchRemoteImage(final String urlStr) {
        imgExec.execute(new Runnable() {
            @Override
            public void run() {
                HttpURLConnection conn = null;
                try {
                    conn = (HttpURLConnection) new URL(urlStr).openConnection();
                    conn.setConnectTimeout(6000);
                    conn.setReadTimeout(8000);
                    BitmapFactory.Options opts = new BitmapFactory.Options();
                    opts.inPreferredConfig = Bitmap.Config.RGB_565;
                    try (InputStream is = conn.getInputStream()) {
                        Bitmap bmp = BitmapFactory.decodeStream(is, null, opts);
                        if (bmp != null) {
                            Bitmap old = remoteBitmap;
                            remoteBitmap = bmp;
                            postInvalidate();
                            if (old != null && !old.isRecycled()) old.recycle();
                        }
                    }
                } catch (Throwable ignored) {
                } finally {
                    if (conn != null) conn.disconnect();
                }
            }
        });
    }

    @Override
    protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        int w = getWidth();
        int h = getHeight();
        if (w <= 0 || h <= 0) return;

        ConfigStore cfg = ConfigStore.get(getContext());
        if ("remote_image".equals(cfg.renderMode) && remoteBitmap != null && !remoteBitmap.isRecycled()) {
            drawDstRect.set(0, 0, w, h);
            canvas.drawBitmap(remoteBitmap, null, drawDstRect, null);
            return;
        }

        if (currentPage >= BoardCanvasRenderer.PAGE_COUNT) {
            currentPage = Math.max(0, BoardCanvasRenderer.PAGE_COUNT - 1);
            scrollDx = 0f;
        }
        int[] shift = BURN_SHIFT[burnShiftIndex];
        canvas.save();
        canvas.translate(shift[0], shift[1]);

        if (BoardCanvasRenderer.editing) {
            // 编辑态实时绘制（需要拖动预览与虚线描边）
            BoardCanvasRenderer.render(canvas, w, h, cfg,
                    DataModels.Repository.get().snapshotAll(), cachedLocalIp, currentPage, scrollDx);
        } else {
            // 常规态：每页预渲染成位图，滑动时直接贴图，落位后也不再重画，避免「整页刷新」
            ensurePageBitmaps(cfg, w, h);
            BoardCanvasRenderer.drawBackgroundOnly(canvas, w, h, cfg);
            int pc = BoardCanvasRenderer.PAGE_COUNT;
            for (int q = Math.max(0, currentPage - 1); q <= Math.min(pc - 1, currentPage + 1); q++) {
                if (q < 0 || q >= pageBmps.length) continue;
                Bitmap b = pageBmps[q];
                if (b == null || b.isRecycled() || !pageValid[q]) continue;
                canvas.drawBitmap(b, (q - currentPage) * (float) w + scrollDx, 0f, null);
            }
            // 命中区域用当前页快照，保证按钮点击准确
            BoardCanvasRenderer.ACTION_HITS.clear();
            BoardCanvasRenderer.CARD_HITS.clear();
            if (currentPage >= 0 && currentPage < pageActions.length) {
                if (pageActions[currentPage] != null) BoardCanvasRenderer.ACTION_HITS.putAll(pageActions[currentPage]);
                if (pageCards[currentPage] != null) BoardCanvasRenderer.CARD_HITS.putAll(pageCards[currentPage]);
            }
            BoardCanvasRenderer.drawChrome(canvas, w, h, cfg, cachedLocalIp, currentPage);
        }

        canvas.restore();
        if (burnDimAlpha > 0) {
            canvas.drawColor(Color.argb(burnDimAlpha, 0, 0, 0));
        }
    }
}
