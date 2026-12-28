package com.zhashu.zhabao.screensaver;

import android.app.Activity;
import android.app.NotificationManager;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.View;
import android.view.WindowManager;

/**
 * 主界面：适用于任意旧手机/平板/电视/中控屏，打开即全屏看板。
 * 同时注册为 HOME 桌面（部分定制系统会拦截 HOME 键，故 BootReceiver 里还有一次兜底拉起）。
 * 所有手势都由 BoardView 自己处理（长按左上切主题、长按右上打开屏保设置、长按中部编辑布局），
 * 这里不再重复挂点击/长按监听，避免与 BoardView 的触摸处理冲突。
 */
public final class MainActivity extends Activity {
    private static final String TAG = "ZhaBao";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
                | WindowManager.LayoutParams.FLAG_FULLSCREEN);

        CoreService.ensureStarted(this);

        setContentView(new BoardView(this));
        hideSystemUi();
    }

    @Override
    protected void onResume() {
        super.onResume();
        hideSystemUi();
        acquireDnd();
    }

    @Override
    public void onBackPressed() {
        // 作为默认桌面时，返回键不允许把看板关掉
    }

    private void hideSystemUi() {
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
    }

    /** 看板运行期间常驻勿扰，避免微信等通知横幅遮挡页头。 */
    private void acquireDnd() {
        if (Build.VERSION.SDK_INT < 23) return;
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (nm == null) return;
        if (!nm.isNotificationPolicyAccessGranted()) {
            Log.w(TAG, "无勿扰访问权限，跳过");
            return;
        }
        try {
            if (nm.getCurrentInterruptionFilter() != NotificationManager.INTERRUPTION_FILTER_NONE) {
                nm.setInterruptionFilter(NotificationManager.INTERRUPTION_FILTER_NONE);
                Log.i(TAG, "看板勿扰已开启");
            }
        } catch (Throwable t) {
            Log.w(TAG, "设置勿扰失败", t);
        }
    }
}
