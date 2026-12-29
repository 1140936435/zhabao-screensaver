package com.zhashu.zhabao.screensaver;

import android.content.Context;
import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * 本地持久化配置仓库（JSON 文件，零数据库开销）。
 */
public final class ConfigStore {
    private static final String CONFIG_FILE = "zhabao_config.json";
    private static final Object LOCK = new Object();
    /** 受模块开关控制的本地卡片；market 是展示用卡片名，等价于 oil + gold。 */
    private static final List<String> KNOWN_MODULES = Arrays.asList("utility", "oil", "gold", "weather");

    public String theme = "door";              // door(中式暗夜) | light(现代白板) | oled(电视纯黑防烧屏)
    public String city = "长春";
    public String province = "吉林";
    public String modules = "utility,oil,gold,weather";
    public String renderMode = "local";        // local(单机原生) | remote_image(远程拉图)
    public String remoteImageUrl = "";
    public int refreshSec = 60;
    public int httpPort = 8899;
    /** 开机自启：关闭后 BootReceiver 不再拉起看板（系统「自启动」权限仍需手动放行）。 */
    public boolean autoStart = true;
    /** 可选的局域网接口密钥；留空表示不校验（默认，兼容老用法）。 */
    public String apiToken = "";

    // 声明式网格布局（供 AI 自主排版，空字符串表示自动均分）
    public float fontScale = 1.0f;
    public String headerStyle = "bar";         // bar | compact | none
    public int gridCols = 0;                   // 0 表示自动
    public int gridRows = 0;                   // 0 表示自动
    public String layoutSlotsJson = "[]";      // [{card_id, col, row, col_span, row_span}]

    // 水电燃气（支持手机网页录入 / Webhook 短信推送）
    /** 电费余额：NaN = 未录入，负数 = 欠费。 */
    public double elecBalance = Double.NaN;
    public String elecUsage = "";
    public double elecMonthCost = 0;
    public boolean elecAutoPay = false;
    /** 本月累计用电（度），<0 表示数据源未提供。 */
    public double elecUsageThisMonth = -1;
    /** 近 7 天用电（度），<0 表示数据源未提供。 */
    public double elecUsageWeek = -1;

    public double gasBalance = -1;
    public String gasUsage = "";
    public double gasMonthCost = 0;
    public boolean gasAutoPay = false;

    // Home Assistant 可选直连
    public boolean haEnabled = false;
    public String haUrl = "";
    public String haToken = "";
    public List<String> haEntities = new ArrayList<>();

    // NAS 聚合数据源：设备侧只填这一个地址，即可同步电费/燃气/水费与自定义卡片
    public String dataSourceUrl = "";
    public int dataSourceSec = 120;
    public long dataSourceLastOkMs = 0L;
    public long dataSourceLastTryMs = 0L;
    public String dataSourceLastError = "";
    public String dataSourceVersion = "";

    private static ConfigStore instance;

    public static ConfigStore get(Context ctx) {
        synchronized (LOCK) {
            if (instance == null) {
                instance = load(ctx.getApplicationContext());
            }
            return instance;
        }
    }

    public static ConfigStore load(Context ctx) {
        ConfigStore cfg = new ConfigStore();
        File f = new File(ctx.getFilesDir(), CONFIG_FILE);
        if (f.exists()) {
            try (FileInputStream fis = new FileInputStream(f)) {
                ByteArrayOutputStream bos = new ByteArrayOutputStream();
                byte[] buf = new byte[4096];
                int n;
                while ((n = fis.read(buf)) > 0) bos.write(buf, 0, n);
                JSONObject obj = new JSONObject(new String(bos.toByteArray(), StandardCharsets.UTF_8));
                cfg.applyJson(obj);
            } catch (Throwable ignored) {
            }
        }
        return cfg;
    }

    public synchronized void save(Context ctx) {
        File f = new File(ctx.getApplicationContext().getFilesDir(), CONFIG_FILE);
        File tmp = new File(ctx.getApplicationContext().getFilesDir(), CONFIG_FILE + ".tmp");
        try (FileOutputStream fos = new FileOutputStream(tmp)) {
            fos.write(toJson().toString(2).getBytes(StandardCharsets.UTF_8));
            fos.flush();
            if (!tmp.renameTo(f)) {
                try (FileOutputStream fos2 = new FileOutputStream(f)) {
                    fos2.write(toJson().toString(2).getBytes(StandardCharsets.UTF_8));
                }
            }
        } catch (Throwable ignored) {
        }
    }

    public synchronized List<String> applyJson(JSONObject obj) {
        List<String> unknownModules = new ArrayList<>();
        if (obj == null) return unknownModules;
        if (obj.has("theme")) {
            String t = obj.optString("theme", "door").trim();
            if ("door".equals(t) || "light".equals(t) || "tech".equals(t) || "oled".equals(t)) theme = t;
        }
        if (obj.has("city")) {
            String c = obj.optString("city", "长春").trim();
            if (!c.isEmpty()) {
                city = c;
                if (!obj.has("province")) {
                    province = guessProvince(c);
                }
            }
        }
        if (obj.has("province")) {
            String p = obj.optString("province", "").trim();
            if (!p.isEmpty()) province = p;
        }
        if (obj.has("modules")) {
            List<String> ignored = new ArrayList<>();
            String kept = normalizeModules(obj.optString("modules", modules), ignored);
            // 全是非法名字时保留原配置，避免一次手滑把所有本地卡片清空
            if (!kept.isEmpty() || ignored.isEmpty()) modules = kept;
            unknownModules.addAll(ignored);
        }
        if (obj.has("render_mode")) {
            String rm = obj.optString("render_mode", "local").trim();
            if ("local".equals(rm) || "remote_image".equals(rm)) renderMode = rm;
        }
        if (obj.has("remote_image_url")) remoteImageUrl = obj.optString("remote_image_url", "").trim();
        if (obj.has("refresh_sec")) refreshSec = Math.max(10, Math.min(3600, obj.optInt("refresh_sec", 60)));
        if (obj.has("http_port")) httpPort = Math.max(1024, Math.min(65535, obj.optInt("http_port", 8899)));
        if (obj.has("auto_start")) autoStart = obj.optBoolean("auto_start", true);
        if (obj.has("api_token")) apiToken = obj.optString("api_token", apiToken).trim();
        if (obj.has("font_scale")) fontScale = (float) Math.max(0.7, Math.min(2.0, obj.optDouble("font_scale", 1.0)));
        if (obj.has("header_style")) {
            String hs = obj.optString("header_style", "bar").trim();
            if ("bar".equals(hs) || "compact".equals(hs) || "none".equals(hs)) headerStyle = hs;
        }
        if (obj.has("grid_cols")) gridCols = Math.max(0, Math.min(12, obj.optInt("grid_cols", 0)));
        if (obj.has("grid_rows")) gridRows = Math.max(0, Math.min(12, obj.optInt("grid_rows", 0)));
        if (obj.has("slots")) {
            Object rawSlots = obj.opt("slots");
            if (rawSlots instanceof JSONArray) {
                layoutSlotsJson = rawSlots.toString();
            } else if (rawSlots instanceof String) {
                layoutSlotsJson = (String) rawSlots;
            }
        }

        if (obj.has("elec_balance") && !obj.isNull("elec_balance")) {
            double eb = obj.optDouble("elec_balance", Double.NaN);
            // -1 是历史“未录入”哨兵值，迁移为 NaN；其余负数保留为欠费
            elecBalance = eb == -1d ? Double.NaN : eb;
        }
        if (obj.has("elec_usage")) elecUsage = obj.optString("elec_usage", elecUsage);
        if (obj.has("elec_month_cost")) elecMonthCost = obj.optDouble("elec_month_cost", elecMonthCost);
        if (obj.has("elec_auto_pay")) elecAutoPay = obj.optBoolean("elec_auto_pay", elecAutoPay);
        if (obj.has("elec_usage_this_month")) elecUsageThisMonth = obj.optDouble("elec_usage_this_month", elecUsageThisMonth);
        if (obj.has("elec_usage_week")) elecUsageWeek = obj.optDouble("elec_usage_week", elecUsageWeek);

        if (obj.has("gas_balance")) gasBalance = obj.optDouble("gas_balance", gasBalance);
        if (obj.has("gas_usage")) gasUsage = obj.optString("gas_usage", gasUsage);
        if (obj.has("gas_month_cost")) gasMonthCost = obj.optDouble("gas_month_cost", gasMonthCost);
        if (obj.has("gas_auto_pay")) gasAutoPay = obj.optBoolean("gas_auto_pay", gasAutoPay);

        if (obj.has("water_balance")) {
            // 旧版本配置兼容：水费已下线，忽略历史水费字段
        }

        if (obj.has("data_source_url")) {
            String ds = obj.optString("data_source_url", "").trim();
            if (!ds.equals(dataSourceUrl)) {
                dataSourceUrl = ds;
                dataSourceLastOkMs = 0L;
                dataSourceLastTryMs = 0L;
                dataSourceLastError = "";
            }
        }
        if (obj.has("data_source_sec")) {
            dataSourceSec = Math.max(20, Math.min(86400, obj.optInt("data_source_sec", dataSourceSec)));
        }

        if (obj.has("ha_enabled")) haEnabled = obj.optBoolean("ha_enabled", haEnabled);
        if (obj.has("ha_url")) haUrl = obj.optString("ha_url", haUrl).trim();
        if (obj.has("ha_token")) haToken = obj.optString("ha_token", haToken).trim();
        if (obj.has("ha_entities")) {
            haEntities.clear();
            Object raw = obj.opt("ha_entities");
            if (raw instanceof JSONArray) {
                JSONArray arr = (JSONArray) raw;
                for (int i = 0; i < arr.length(); i++) {
                    String s = arr.optString(i, "").trim();
                    if (!s.isEmpty()) haEntities.add(s);
                }
            } else if (raw instanceof String) {
                for (String s : ((String) raw).split(",")) {
                    String t = s.trim();
                    if (!t.isEmpty()) haEntities.add(t);
                }
            }
        }
        return unknownModules;
    }

    /** 只保留已知模块名（market 归一为 oil+gold），返回逗号拼接结果，非法名字放进 unknownOut。 */
    static String normalizeModules(String raw, List<String> unknownOut) {
        Set<String> kept = new LinkedHashSet<>();
        for (String token : raw.toLowerCase().split("[,\\s]+")) {
            if (token.isEmpty()) continue;
            if ("market".equals(token)) {
                kept.add("oil");
                kept.add("gold");
            } else if (KNOWN_MODULES.contains(token)) {
                kept.add(token);
            } else {
                unknownOut.add(token);
            }
        }
        StringBuilder sb = new StringBuilder();
        for (String m : kept) {
            if (sb.length() > 0) sb.append(',');
            sb.append(m);
        }
        return sb.toString();
    }

    public synchronized JSONObject toJson() {
        JSONObject obj = new JSONObject();
        try {
            obj.put("theme", theme);
            obj.put("city", city);
            obj.put("province", province);
            obj.put("modules", modules);
            obj.put("render_mode", renderMode);
            obj.put("remote_image_url", remoteImageUrl);
            obj.put("refresh_sec", refreshSec);
            obj.put("http_port", httpPort);
            obj.put("auto_start", autoStart);
            obj.put("api_token", apiToken);
            obj.put("font_scale", fontScale);
            obj.put("header_style", headerStyle);
            obj.put("grid_cols", gridCols);
            obj.put("grid_rows", gridRows);
            try { obj.put("slots", new JSONArray(layoutSlotsJson)); } catch (Throwable e) { obj.put("slots", new JSONArray()); }

            if (Double.isNaN(elecBalance)) obj.put("elec_balance", JSONObject.NULL);
            else obj.put("elec_balance", elecBalance);
            obj.put("elec_usage", elecUsage);
            obj.put("elec_month_cost", elecMonthCost);
            obj.put("elec_auto_pay", elecAutoPay);
            obj.put("elec_usage_this_month", elecUsageThisMonth);
            obj.put("elec_usage_week", elecUsageWeek);

            obj.put("gas_balance", gasBalance);
            obj.put("gas_usage", gasUsage);
            obj.put("gas_month_cost", gasMonthCost);
            obj.put("gas_auto_pay", gasAutoPay);

            obj.put("data_source_url", dataSourceUrl);
            obj.put("data_source_sec", dataSourceSec);
            obj.put("data_source_last_ok_ms", dataSourceLastOkMs);
            obj.put("data_source_last_error", dataSourceLastError);
            obj.put("data_source_version", dataSourceVersion);

            obj.put("ha_enabled", haEnabled);
            obj.put("ha_url", haUrl);
            obj.put("ha_token", haToken);
            JSONArray arr = new JSONArray();
            for (String e : haEntities) arr.put(e);
            obj.put("ha_entities", arr);
        } catch (Throwable ignored) {
        }
        return obj;
    }

    public synchronized boolean isModuleEnabled(String name) {
        Set<String> set = new LinkedHashSet<>(Arrays.asList(modules.toLowerCase().split("[,\\s]+")));
        return set.contains(name.toLowerCase());
    }

    public static String guessProvince(String city) {
        if (city == null) return "湖南";
        String c = city.replace("市", "").trim();
        if (c.contains("北京")) return "北京";
        if (c.contains("上海")) return "上海";
        if (c.contains("天津")) return "天津";
        if (c.contains("重庆")) return "重庆";
        if (c.contains("长沙") || c.contains("株洲") || c.contains("湘潭") || c.contains("岳阳") || c.contains("衡阳")) return "湖南";
        if (c.contains("广州") || c.contains("深圳") || c.contains("佛山") || c.contains("东莞") || c.contains("珠海")) return "广东";
        if (c.contains("杭州") || c.contains("宁波") || c.contains("温州") || c.contains("嘉兴")) return "浙江";
        if (c.contains("南京") || c.contains("苏州") || c.contains("无锡") || c.contains("常州")) return "江苏";
        if (c.contains("成都") || c.contains("绵阳")) return "四川";
        if (c.contains("武汉") || c.contains("宜昌")) return "湖北";
        if (c.contains("西安")) return "陕西";
        if (c.contains("郑州")) return "河南";
        if (c.contains("济南") || c.contains("青岛")) return "山东";
        if (c.contains("福州") || c.contains("厦门")) return "福建";
        if (c.contains("合肥")) return "安徽";
        if (c.contains("南昌")) return "江西";
        if (c.contains("昆明")) return "云南";
        if (c.contains("贵阳")) return "贵州";
        if (c.contains("南宁")) return "广西";
        if (c.contains("海口") || c.contains("三亚")) return "海南";
        if (c.contains("石家庄")) return "河北";
        if (c.contains("太原")) return "山西";
        if (c.contains("沈阳") || c.contains("大连")) return "辽宁";
        if (c.contains("长春")) return "吉林";
        if (c.contains("哈尔滨")) return "黑龙江";
        if (c.contains("兰州")) return "甘肃";
        if (c.contains("呼和浩特")) return "内蒙古";
        if (c.contains("乌鲁木齐")) return "新疆";
        if (c.contains("银川")) return "宁夏";
        if (c.contains("西宁")) return "青海";
        if (c.contains("拉萨")) return "西藏";
        return "湖南";
    }
}
