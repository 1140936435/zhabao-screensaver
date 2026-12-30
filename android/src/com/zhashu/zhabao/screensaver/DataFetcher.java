package com.zhashu.zhabao.screensaver;

import android.content.Context;
import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * 零依赖单机数据采集器（全原生 HttpURLConnection，单次流量 <50KB）。
 * 支持：水电燃气、全国省市油价、上海金价 AU9999、实时天气、可选 HA 直连。
 */
public final class DataFetcher {

    public static void refreshAll(Context ctx) {
        refreshAll(ctx, false);
    }

    public static void refreshAll(Context ctx, boolean forceWater) {
        ConfigStore cfg = ConfigStore.get(ctx);
        DataModels.Repository repo = DataModels.Repository.get();
        repo.ensureLoaded(ctx);

        // 0. NAS 聚合数据源（填了地址就自动覆盖水电燃气与自定义卡片）
        pullDataSource(ctx, cfg, forceWater);

        // 1. 电费与燃气卡片（先秒级渲染缓存）
        if (cfg.isModuleEnabled("utility")) {
            repo.putBuiltin(buildUtilityCard(cfg));
        } else {
            repo.removeBuiltin("utility");
        }

        // 2. 油价与金价卡片（国内公开直连，免 Key）；拉取失败时保留上一次有效行情
        boolean wantOil = cfg.isModuleEnabled("oil");
        boolean wantGold = cfg.isModuleEnabled("gold");
        if (wantOil || wantGold) {
            DataModels.Card mk = buildMarketCard(cfg, wantOil, wantGold);
            if (!(mk.failed && repo.hasBuiltin("market"))) repo.putBuiltin(mk);
        } else {
            repo.removeBuiltin("market");
        }

        // 3. 城市天气卡片；网络失败时保留上一次有效天气
        if (cfg.isModuleEnabled("weather")) {
            DataModels.Card wc = buildWeatherCard(cfg);
            if (!(wc.failed && repo.hasBuiltin("weather"))) repo.putBuiltin(wc);
        } else {
            repo.removeBuiltin("weather");
        }

        // 4. 可选 Home Assistant 原生直连卡片
        if (cfg.haEnabled && cfg.haUrl != null && !cfg.haUrl.isEmpty()
                && cfg.haToken != null && !cfg.haToken.isEmpty() && !cfg.haEntities.isEmpty()) {
            repo.putBuiltin(buildHaCard(cfg));
        } else {
            repo.removeBuiltin("ha_direct");
        }

        repo.notifyChanged();
    }

    // ==================== NAS 聚合数据源 ====================
    // 设备侧只在配置页填一个 NAS 地址，网关返回 /zhabao.json 即可同步全部数据，
    // 之后 NAS 端增删数据源都不用再碰手机。

    private static long dsLastTryMs = 0L;

    public static String normalizeBase(String url) {
        String s = url == null ? "" : url.trim();
        if (s.isEmpty()) return "";
        String low = s.toLowerCase();
        if (!low.startsWith("http://") && !low.startsWith("https://")) s = "http://" + s;
        while (s.endsWith("/")) s = s.substring(0, s.length() - 1);
        return s;
    }

    public static boolean hasDataSource(ConfigStore cfg) {
        return cfg != null && !normalizeBase(cfg.dataSourceUrl).isEmpty();
    }

    /** 独立于 15 分钟全量刷新的轻量轮询：只拉 NAS 聚合数据并重画水电气卡片。 */
    public static void refreshDataSourceOnly(Context ctx) {
        ConfigStore cfg = ConfigStore.get(ctx);
        if (!hasDataSource(cfg)) return;
        DataModels.Repository repo = DataModels.Repository.get();
        repo.ensureLoaded(ctx);
        if (pullDataSource(ctx, cfg, false) && cfg.isModuleEnabled("utility")) {
            repo.putBuiltin(buildUtilityCard(cfg));
            repo.notifyChanged();
        }
    }

    /** 点击设备按钮后立即强刷一次 NAS 数据，让设定温度/用电量马上更新。 */
    public static void refreshDataSourceNow(Context ctx) {
        ConfigStore cfg = ConfigStore.get(ctx);
        if (!hasDataSource(cfg)) return;
        DataModels.Repository repo = DataModels.Repository.get();
        repo.ensureLoaded(ctx);
        if (pullDataSource(ctx, cfg, true)) {
            if (cfg.isModuleEnabled("utility")) repo.putBuiltin(buildUtilityCard(cfg));
            repo.notifyChanged();
        }
    }

    private static boolean pullDataSource(Context ctx, ConfigStore cfg, boolean force) {
        String base = normalizeBase(cfg.dataSourceUrl);
        if (base.isEmpty()) return false;

        long now = System.currentTimeMillis();
        long intervalMs = Math.max(20L, (long) cfg.dataSourceSec) * 1000L;
        boolean lastFailed = cfg.dataSourceLastError != null && !cfg.dataSourceLastError.isEmpty();
        if (!force && !lastFailed && dsLastTryMs > 0 && (now - dsLastTryMs) < intervalMs) return false;
        dsLastTryMs = now;
        cfg.dataSourceLastTryMs = now;

        try {
            String raw = httpGet(base + "/zhabao.json", null, 8000);
            JSONObject root = new JSONObject(raw);
            applyDataSource(ctx, cfg, root);
            cfg.dataSourceLastOkMs = now;
            cfg.dataSourceLastError = "";
            cfg.dataSourceVersion = root.optString("version", "");
            cfg.save(ctx);
            return true;
        } catch (Throwable e) {
            String msg = e.getClass().getSimpleName();
            if (e.getMessage() != null && !e.getMessage().isEmpty()) msg = e.getMessage();
            if (msg.length() > 120) msg = msg.substring(0, 120);
            cfg.dataSourceLastError = msg;
            cfg.save(ctx);
            return false;
        }
    }

    private static void applyDataSource(Context ctx, ConfigStore cfg, JSONObject root) {
        JSONObject elec = root.optJSONObject("electricity");
        if (elec != null) {
            if (elec.has("balance") && !elec.isNull("balance")) {
                cfg.elecBalance = elec.optDouble("balance", cfg.elecBalance);
            }
            if (elec.has("month_cost")) cfg.elecMonthCost = elec.optDouble("month_cost", cfg.elecMonthCost);
            if (elec.has("auto_pay")) cfg.elecAutoPay = elec.optBoolean("auto_pay", cfg.elecAutoPay);
            String u = optText(elec, "month_usage");
            if (!u.isEmpty()) cfg.elecUsage = u;
            cfg.elecUsageThisMonth = optUsage(elec, "current_month_usage", cfg.elecUsageThisMonth);
            cfg.elecUsageWeek = optUsage(elec, "week_usage", cfg.elecUsageWeek);
            JSONArray dayList = elec.optJSONArray("days");
            if (dayList != null) {
                double[] sums = sumUsageDays(dayList);
                if (cfg.elecUsageThisMonth < 0 && sums[0] >= 0) cfg.elecUsageThisMonth = sums[0];
                if (cfg.elecUsageWeek < 0 && sums[1] >= 0) cfg.elecUsageWeek = sums[1];
            }
        }

        JSONObject gas = root.optJSONObject("gas");
        if (gas != null) {
            if (gas.has("balance")) cfg.gasBalance = gas.optDouble("balance", cfg.gasBalance);
            if (gas.has("month_cost")) cfg.gasMonthCost = gas.optDouble("month_cost", cfg.gasMonthCost);
            if (gas.has("auto_pay")) cfg.gasAutoPay = gas.optBoolean("auto_pay", cfg.gasAutoPay);
            String u = optText(gas, "month_usage");
            if (!u.isEmpty()) cfg.gasUsage = u;
        }

        JSONObject water = root.optJSONObject("water");
        if (water != null) {
            // 水费已下线：旧数据源若仍下发 water 字段直接忽略
        }

        JSONArray cards = root.optJSONArray("cards");
        if (cards != null) {
            DataModels.Repository repo = DataModels.Repository.get();
            repo.ensureLoaded(ctx);
            java.util.Set<String> ids = new java.util.HashSet<>();
            for (int i = 0; i < cards.length(); i++) {
                JSONObject co = cards.optJSONObject(i);
                if (co == null) continue;
                String cid = co.optString("id", "").trim();
                if (cid.isEmpty()) continue;
                ids.add(cid);
                DataModels.Card card = DataModels.Card.fromJson(cid, co, true);
                card.fromBundle = true;
                repo.putExternal(ctx, card);
            }
            // NAS 端已删除的卡片连续 3 次同步都没出现 → 自动下屏，避免陈旧卡片越积越多
            repo.alignBundle(ctx, ids, 3);
        }
    }

    private static String optText(JSONObject o, String key) {
        if (o == null || !o.has(key)) return "";
        Object raw = o.opt(key);
        if (raw == null || raw == JSONObject.NULL) return "";
        return String.valueOf(raw).trim();
    }

    /** 配置页「测试连接」用：只读解析，不落盘。 */
    public static JSONObject probeDataSource(String url) {
        JSONObject out = new JSONObject();
        String base = normalizeBase(url);
        try {
            String raw = httpGet(base + "/zhabao.json", null, 8000);
            JSONObject root = new JSONObject(raw);
            out.put("ok", true);
            out.put("base", base);
            out.put("version", root.optString("version", ""));
            JSONObject elec = root.optJSONObject("electricity");
            if (elec != null && elec.has("balance")) out.put("elec_balance", elec.optDouble("balance", -1));
            JSONObject gas = root.optJSONObject("gas");
            if (gas != null && gas.has("balance")) out.put("gas_balance", gas.optDouble("balance", -1));
            JSONObject water = root.optJSONObject("water");
            if (water != null && water.has("balance")) out.put("water_balance", water.optDouble("balance", -1));
            JSONArray cards = root.optJSONArray("cards");
            out.put("cards_count", cards == null ? 0 : cards.length());
        } catch (Throwable e) {
            String msg = e.getClass().getSimpleName();
            if (e.getMessage() != null && !e.getMessage().isEmpty()) msg = e.getMessage();
            if (msg.length() > 120) msg = msg.substring(0, 120);
            try {
                out.put("ok", false);
                out.put("base", base);
                out.put("error", msg);
            } catch (Throwable ignored) {}
        }
        return out;
    }

    private static DataModels.Card buildUtilityCard(ConfigStore cfg) {
        DataModels.Card card = new DataModels.Card();
        card.id = "utility";
        card.title = "电费与燃气";
        boolean dsOn = hasDataSource(cfg);
        boolean dsErr = cfg.dataSourceLastError != null && !cfg.dataSourceLastError.isEmpty();
        if (dsOn) {
            card.subtitle = cfg.city + (dsErr ? " · NAS连接异常(重试中)" : " · NAS自动同步");
        } else {
            card.subtitle = cfg.city + " · 手机扫码可随时更新";
        }
        card.priority = 10;
        card.updatedAtMs = System.currentTimeMillis();

        card.items.add(makeUtilityItem("电费", cfg.elecBalance, cfg.elecUsage, cfg.elecMonthCost,
                cfg.elecUsageThisMonth, cfg.elecUsageWeek, cfg.elecAutoPay));
        card.items.add(makeUtilityItem("燃气", cfg.gasBalance, cfg.gasUsage, cfg.gasMonthCost,
                -1, -1, cfg.gasAutoPay));
        return card;
    }

    /** 读取用电量字段：兼容数字与 "12.6 kWh" 文本；缺失或解析不了时保留原值。 */
    private static double optUsage(JSONObject o, String key, double fallback) {
        if (o == null || !o.has(key)) return fallback;
        Object v = o.opt(key);
        if (v == null || JSONObject.NULL.equals(v)) return fallback;
        String s = String.valueOf(v).replaceAll("[^0-9.\\-]", "");
        if (s.isEmpty()) return fallback;
        try {
            return Double.parseDouble(s);
        } catch (Throwable t) {
            return fallback;
        }
    }

    /** 由每日电量数组累加「本月」与「近 7 天」：返回 {本月, 近7天}，-1 表示无可用数据。 */
    private static double[] sumUsageDays(JSONArray days) {
        double month = -1;
        double week = -1;
        String monthPrefix = new SimpleDateFormat("yyyy-MM", Locale.CHINA).format(new Date());
        String weekFrom = new SimpleDateFormat("yyyy-MM-dd", Locale.CHINA)
                .format(new Date(System.currentTimeMillis() - 6L * 86400000L));
        for (int i = 0; i < days.length(); i++) {
            JSONObject d = days.optJSONObject(i);
            if (d == null) continue;
            String date = d.optString("date", "").trim();
            if (date.isEmpty()) continue;
            double kwh = optUsage(d, "usage", optUsage(d, "kwh", -1));
            if (kwh < 0) continue;
            if (date.startsWith(monthPrefix)) month = Math.max(0, month) + kwh;
            if (date.compareTo(weekFrom) >= 0) week = Math.max(0, week) + kwh;
        }
        return new double[]{month, week};
    }

    /** 账单覆盖天数：余额可用天数按「整月 30 天」估算，避免月初分母只有 1~3 天导致误报。 */
    private static final double BILLING_DAYS = 30.0;

    private static DataModels.CardItem makeUtilityItem(
            String name, double balance, String usage, double monthCost,
            double usageThisMonth, double usageWeek, boolean autoPay) {
        if (Double.isNaN(balance)) {
            return DataModels.CardItem.progress(name, "待录入", "手机扫码配置页录入", 0f, "muted");
        }
        if (balance < 0) {
            // 负余额 = 欠费：红色预警，可用天数无意义，改为展示欠费金额
            double owe = Math.abs(balance);
            boolean isElecOwe = "电费".equals(name);
            boolean freshOwe = isElecOwe && (usageThisMonth >= 0 || usageWeek >= 0);
            StringBuilder oweSub = new StringBuilder(String.format(Locale.CHINA, "欠费¥%.2f", owe));
            if (freshOwe) {
                if (usageThisMonth >= 0) {
                    oweSub.append(String.format(Locale.CHINA, " · 本月%.1f度", usageThisMonth));
                }
                if (usageWeek >= 0) {
                    oweSub.append(String.format(Locale.CHINA, " · 近7天%.0f度", usageWeek));
                }
            } else if (usage != null && !usage.isEmpty()) {
                if (isElecOwe) {
                    oweSub.append(" · 上月")
                            .append(usage.trim().replaceAll("(?i)\\s*kWh", "").trim())
                            .append("度");
                } else {
                    oweSub.append(" · ").append(usage);
                }
            }
            oweSub.append(" · 请及时充值");
            if (autoPay) oweSub.append(" · 自动充");
            return DataModels.CardItem.progress(name, String.format(Locale.CHINA, "-¥%.2f", owe),
                    oweSub.toString(), 0f, "crit");
        }
        String val = String.format(Locale.CHINA, "¥%.2f", balance);
        float daysLeft = 30f;
        if (monthCost > 0.1) {
            double daily = monthCost / BILLING_DAYS;
            daysLeft = (float) Math.max(0.0, balance / Math.max(0.01, daily));
        }
        StringBuilder sub = new StringBuilder();
        boolean isElec = "电费".equals(name);
        // 数据源给了「本月 / 近 7 天」电量时优先展示，此时省略上期电费，避免一行塞不下
        boolean fresh = isElec && (usageThisMonth >= 0 || usageWeek >= 0);
        if (fresh) {
            if (usageThisMonth >= 0) {
                sub.append(String.format(Locale.CHINA, "本月%.1f度", usageThisMonth));
            }
            if (usageWeek >= 0) {
                if (sub.length() > 0) sub.append(" · ");
                sub.append(String.format(Locale.CHINA, "近7天%.0f度", usageWeek));
            }
            sub.append(" · ");
        } else if (usage != null && !usage.isEmpty()) {
            if (isElec) {
                // 国网返回的 44 kWh 为上月电量，与桌面端口径保持一致
                sub.append("上月")
                        .append(usage.trim().replaceAll("(?i)\\s*kWh", "").trim())
                        .append("度")
                        .append(" · ");
            } else {
                sub.append(usage).append(" · ");
            }
        }
        if (isElec && !fresh && monthCost > 0.1) {
            sub.append(String.format(Locale.CHINA, "上期¥%.2f · ", monthCost));
        }
        if (monthCost > 0.1) {
            sub.append(String.format(Locale.CHINA, "约%.0f天", daysLeft));
        } else {
            sub.append("正常计费");
        }
        if (autoPay) sub.append(" · 自动充");

        String level = "ok";
        if (autoPay) {
            if (monthCost > 0.1 && daysLeft <= 1f) level = "crit";
        } else {
            if (monthCost > 0.1 && daysLeft <= 3f) level = "crit";
            else if (monthCost > 0.1 && daysLeft <= 7f) level = "warn";
            else if (balance < 20.0) level = "warn";
        }
        float pct = Math.min(100f, Math.max(4f, (daysLeft / 30f) * 100f));
        return DataModels.CardItem.progress(name, val, sub.toString(), pct, level);
    }

    /** 成品油「十个工作日一调」：从本期调价日往后数 10 个工作日（跳过周末，遇法定节假日会顺延）。 */
    private static String nextAdjustDate(String lastDate) {
        try {
            SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd", Locale.CHINA);
            f.setLenient(false);
            Date d = f.parse(lastDate);
            if (d == null) return "";
            java.util.Calendar c = java.util.Calendar.getInstance();
            c.setTime(d);
            int left = 10;
            while (left > 0) {
                c.add(java.util.Calendar.DAY_OF_MONTH, 1);
                int wd = c.get(java.util.Calendar.DAY_OF_WEEK);
                if (wd != java.util.Calendar.SATURDAY && wd != java.util.Calendar.SUNDAY) left--;
            }
            return f.format(c.getTime());
        } catch (Throwable t) {
            return "";
        }
    }

    private static DataModels.Card buildMarketCard(ConfigStore cfg, boolean wantOil, boolean wantGold) {
        DataModels.Card card = new DataModels.Card();
        card.id = "market";
        card.title = "油价与金价";
        card.subtitle = cfg.province + "实时参考";
        card.priority = 20;
        card.updatedAtMs = System.currentTimeMillis();
        boolean oilOk = !wantOil, goldOk = !wantGold;

        if (wantOil) {
            try {
                String provEnc = URLEncoder.encode(cfg.province, "UTF-8");
                String url = "https://datacenter-web.eastmoney.com/api/data/v1/get"
                        + "?reportName=RPTA_WEB_YJ_JH&columns=ALL&pageSize=2"
                        + "&sortColumns=DIM_DATE&sortTypes=-1"
                        + "&filter=(CITYNAME%3D%22" + provEnc + "%22)";
                String raw = httpGet(url, null, 8000);
                JSONObject root = new JSONObject(raw);
                JSONArray data = root.optJSONObject("result").optJSONArray("data");
                if (data != null && data.length() > 0) {
                    JSONObject row = data.getJSONObject(0);
                    double v92 = row.optDouble("V92", 0);
                    double v95 = row.optDouble("V95", 0);
                    double v0 = row.optDouble("V0", 0);
                    String date = row.optString("DIM_DATE", "").split(" ")[0];
                    if (v92 > 0) {
                        // 东财给的是本期调价生效日，卡片上改为展示下一轮调价窗口
                        String nextDate = nextAdjustDate(date);
                        String sub = (nextDate.isEmpty() ? "调价日 " + date : "下次调价 " + nextDate + "（预计）")
                                + (v0 > 0 ? String.format(Locale.CHINA, " · 0# ¥%.2f", v0) : "");
                        card.items.add(DataModels.CardItem.metric(
                                "汽油",
                                String.format(Locale.CHINA, "¥%.2f / ¥%.2f", v92, v95),
                                sub,
                                "ok"));
                        oilOk = true;
                    }
                }
            } catch (Throwable e) {
                card.items.add(DataModels.CardItem.kv("本地油价", "拉取重试中", "muted"));
            }
        }

        if (wantGold) {
            try {
                // push2 实时接口在部分网络下直接断连，改用 push2his 日K：取最新两根算价格与涨跌
                String url = "https://push2his.eastmoney.com/api/qt/stock/kline/get"
                        + "?secid=118.AU9999&fields1=f1&fields2=f51,f53&klt=101&fqt=0&end=20500101&lmt=2";
                String raw = httpGet(url, null, 8000);
                JSONArray klines = new JSONObject(raw).optJSONObject("data").optJSONArray("klines");
                if (klines != null && klines.length() > 0) {
                    String[] last = klines.getString(klines.length() - 1).split(",");
                    double price = Double.parseDouble(last[1].trim());
                    double pct = 0;
                    if (klines.length() > 1) {
                        String[] prev = klines.getString(klines.length() - 2).split(",");
                        double prevPrice = Double.parseDouble(prev[1].trim());
                        if (prevPrice > 0) pct = (price - prevPrice) / prevPrice * 100.0;
                    }
                    String pctStr = String.format(Locale.CHINA, "%+.2f%%", pct);
                    String lvl = pct > 0 ? "crit" : (pct < 0 ? "ok" : "muted");
                    card.items.add(DataModels.CardItem.metric(
                            "金价",
                            String.format(Locale.CHINA, "¥%.2f", price),
                            "AU9999 元/克 · " + pctStr,
                            lvl));
                    goldOk = true;
                }
            } catch (Throwable e) {
                card.items.add(DataModels.CardItem.kv("上海金 AU9999", "拉取重试中", "muted"));
            }
        }

        if (card.items.isEmpty()) {
            card.items.add(DataModels.CardItem.kv("行情数据", "等待联网刷新", "muted"));
        }
        card.failed = !(oilOk && goldOk);
        return card;
    }

    /** wttr.in 天气描述的中文兜底映射（lang_zh 仍返回英文时使用），顺序即优先级。 */
    private static final String[][] WEATHER_ZH = {
            {"thunder", "雷阵雨"}, {"thundery", "雷阵雨"},
            {"blizzard", "暴雪"},
            {"torrential", "暴雨"},
            {"heavy snow", "大雪"},
            {"moderate snow", "中雪"},
            {"light snow", "小雪"}, {"patchy snow", "小雪"}, {"blowing snow", "小雪"},
            {"heavy rain", "大雨"},
            {"moderate rain", "中雨"},
            {"sleet", "雨夹雪"},
            {"freezing rain", "冻雨"}, {"ice pellets", "冻雨"},
            {"light rain", "小雨"}, {"patchy rain", "小雨"}, {"drizzle", "小雨"},
            {"freezing fog", "冻雾"},
            {"severe smog", "重度霾"},
            {"moderate smog", "中度霾"},
            {"smog", "霾"}, {"smoky", "霾"}, {"smoke", "霾"},
            {"dust", "浮尘"}, {"sand", "浮尘"},
            {"haze", "霾"},
            {"mist", "薄雾"},
            {"fog", "雾"},
            {"overcast", "阴"},
            {"partly cloudy", "多云"},
            {"cloudy", "多云"},
            {"sunny", "晴"}, {"clear", "晴"}
    };

    private static String localizeWeather(String desc) {
        String s = desc == null ? "" : desc.trim();
        if (s.isEmpty()) return "实时天气";
        if (s.matches(".*[\\u4e00-\\u9fa5].*")) return s;
        String lower = s.toLowerCase(Locale.CHINA);
        for (String[] pair : WEATHER_ZH) {
            if (lower.contains(pair[0])) return pair[1];
        }
        return s;
    }

    private static DataModels.Card buildWeatherCard(ConfigStore cfg) {
        DataModels.Card card = new DataModels.Card();
        card.id = "weather";
        card.title = cfg.city + "天气";
        card.subtitle = "实时气象";
        card.priority = 30;
        card.updatedAtMs = System.currentTimeMillis();

        try {
            String cityEnc = URLEncoder.encode(cfg.city, "UTF-8");
            String raw = httpGet("https://wttr.in/" + cityEnc + "?format=j1&lang=zh", null, 8000);
            JSONObject root = new JSONObject(raw);
            JSONArray curArr = root.optJSONArray("current_condition");
            if (curArr != null && curArr.length() > 0) {
                JSONObject cur = curArr.getJSONObject(0);
                String temp = cur.optString("temp_C", "--");
                String feels = cur.optString("FeelsLikeC", "--");
                String hum = cur.optString("humidity", "--");
                String desc = "晴朗";
                JSONArray zhArr = cur.optJSONArray("lang_zh");
                if (zhArr != null && zhArr.length() > 0) {
                    desc = zhArr.getJSONObject(0).optString("value", desc);
                }
                // wttr.in 的中文翻译经常仍然返回英文（如 Severe smog），这里按关键词兜底翻译
                desc = localizeWeather(desc);
                card.items.add(DataModels.CardItem.metric("当前温度", temp + "°C", desc + " · 体感 " + feels + "°C", "ok"));
                card.items.add(DataModels.CardItem.kv("相对湿度", hum + "%", "ok"));

                JSONArray weatherArr = root.optJSONArray("weather");
                if (weatherArr != null && weatherArr.length() > 0) {
                    JSONObject today = weatherArr.getJSONObject(0);
                    String minT = today.optString("mintempC", "--");
                    String maxT = today.optString("maxtempC", "--");
                    card.items.add(DataModels.CardItem.kv("今日温差", minT + "°C ~ " + maxT + "°C", "muted"));
                }
            }
        } catch (Throwable e) {
            card.failed = true;
            card.items.add(DataModels.CardItem.kv("实时天气", "暂未获取到（联网后自动刷新）", "muted"));
        }
        return card;
    }

    private static DataModels.Card buildHaCard(ConfigStore cfg) {
        DataModels.Card card = new DataModels.Card();
        card.id = "ha_direct";
        card.title = "智能家居 · HA";
        card.subtitle = "直连同步";
        card.priority = 15;
        card.updatedAtMs = System.currentTimeMillis();

        String base = cfg.haUrl.endsWith("/") ? cfg.haUrl.substring(0, cfg.haUrl.length() - 1) : cfg.haUrl;
        for (String entityId : cfg.haEntities) {
            try {
                String raw = httpGet(base + "/api/states/" + entityId, "Bearer " + cfg.haToken, 6000);
                JSONObject obj = new JSONObject(raw);
                String state = obj.optString("state", "--");
                JSONObject attr = obj.optJSONObject("attributes");
                String name = (attr != null) ? attr.optString("friendly_name", entityId) : entityId;
                String unit = (attr != null) ? attr.optString("unit_of_measurement", "") : "";

                if ("%".equals(unit)) {
                    float pct = Float.parseFloat(state);
                    String lvl = pct <= 15f ? "crit" : (pct <= 30f ? "warn" : "ok");
                    card.items.add(DataModels.CardItem.progress(name, state + "%", "", pct, lvl));
                } else {
                    String val = unit.isEmpty() ? state : (state + " " + unit);
                    String lvl = ("unavailable".equalsIgnoreCase(state) || "unknown".equalsIgnoreCase(state)) ? "muted" : "ok";
                    card.items.add(DataModels.CardItem.kv(name, val, lvl));
                }
            } catch (Throwable e) {
                card.items.add(DataModels.CardItem.kv(entityId, "读取失败", "muted"));
            }
        }
        return card;
    }

    public static String httpGet(String urlStr, String authHeader, int timeoutMs) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setConnectTimeout(timeoutMs);
        conn.setReadTimeout(timeoutMs);
        conn.setRequestMethod("GET");
        conn.setRequestProperty("User-Agent", "ZhaBaoScreenSaver/1.5.0");
        if (authHeader != null && !authHeader.isEmpty()) {
            conn.setRequestProperty("Authorization", authHeader);
        }
        try (InputStream is = conn.getInputStream()) {
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = is.read(buf)) > 0) bos.write(buf, 0, n);
            return new String(bos.toByteArray(), StandardCharsets.UTF_8);
        } finally {
            conn.disconnect();
        }
    }
}
