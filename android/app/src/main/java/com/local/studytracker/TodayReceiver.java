package com.local.studytracker;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Re-posts the Today notification when it's swiped away, when a window starts
 * or ends, at midnight, after a reboot or app update, and when the clock or
 * time zone changes.
 */
public class TodayReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context ctx, Intent intent) {
        TodayNotifier.refresh(ctx);
    }
}
