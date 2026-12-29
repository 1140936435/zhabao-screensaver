package com.zhashu.zhabao.screensaver;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * 开机自启广播接收器：设备断电重启后自动恢复后台服务，彻底不依赖 ADB。
 */
public final class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        // 设置页可关闭开机自启；关闭后连后台服务也不启动，完全交给用户手动打开
        if (!ConfigStore.get(context).autoStart) return;
        CoreService.ensureStarted(context);
        // 部分定制系统不允许第三方应用设为默认桌面，这里再主动拉起一次看板做兜底
        try {
            Intent board = new Intent(context, MainActivity.class);
            board.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);
            context.startActivity(board);
        } catch (Throwable ignored) {}
    }
}
