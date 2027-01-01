package com.local.studytracker;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Called from web/web-api.js whenever the data changes. Receives the upcoming
 * days (already worked out in JS) and refreshes the status-bar notification.
 */
@CapacitorPlugin(name = "TodayNotification")
public class TodayNotificationPlugin extends Plugin {

    @PluginMethod
    public void update(PluginCall call) {
        String days = call.getString("days");
        if (days == null) {
            call.reject("Missing days");
            return;
        }
        TodayNotifier.saveDays(getContext(), days);
        TodayNotifier.refresh(getContext());
        call.resolve();
    }
}
