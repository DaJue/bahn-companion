package app.bahncompanion.mobile;

import android.Manifest;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import org.json.JSONObject;

@CapacitorPlugin(name = "SavedTrips", permissions = {
    @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
})
public final class SavedTripsPlugin extends Plugin {
    private static final String PERMISSION_PREFS = "bahn_notification_permission";
    private final SharedPreferences.OnSharedPreferenceChangeListener stateListener = (preferences, key) -> {
        try {
            notifyListeners("changed", JSObject.fromJSONObject(TripStore.snapshot(getContext())));
        } catch (Exception ignored) {
            // The next snapshot request can reload the store.
        }
    };

    @Override
    public void load() {
        TripStore.preferences(getContext()).registerOnSharedPreferenceChangeListener(stateListener);
        readOpenTrip(getActivity().getIntent());
    }

    @Override
    protected void handleOnDestroy() {
        TripStore.preferences(getContext()).unregisterOnSharedPreferenceChangeListener(stateListener);
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        readOpenTrip(intent);
    }

    private void readOpenTrip(Intent intent) {
        if (intent == null || !TripNotifications.OPEN_TRIP.equals(intent.getAction())) return;
        String id = intent.getStringExtra(TripNotifications.TRIP_ID);
        if (id != null && !id.isEmpty()) {
            intent.setAction(null);
            notifyListeners("openTrip", new JSObject().put("id", id), true);
        }
    }

    @PluginMethod
    public void initialize(PluginCall call) {
        respond(call, () -> TripStore.initialize(getContext(), call.getArray("legacy"), call.getObject("settings")), true);
    }

    @PluginMethod
    public void snapshot(PluginCall call) {
        respond(call, () -> TripStore.snapshot(getContext()), true);
    }

    @PluginMethod
    public void put(PluginCall call) {
        respond(call, () -> TripStore.put(getContext(), call.getArray("entries")), true);
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String id = call.getString("id");
        if ((id == null || id.isEmpty()) && !Boolean.TRUE.equals(call.getBoolean("all", false))) {
            call.reject("未选择要删除的行程。");
            return;
        }
        respond(call, () -> TripStore.remove(getContext(), Boolean.TRUE.equals(call.getBoolean("all", false)) ? null : id), true);
    }

    @PluginMethod
    public void refresh(PluginCall call) {
        respond(call, () -> TripStore.refresh(getContext(), call.getData(), false), true);
    }

    @PluginMethod
    public void notifications(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        try {
            TripStore.setEnabled(getContext(), enabled);
            TripNotifications.ensureChannel(getContext());
            if (enabled && Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED) {
                SharedPreferences permission = getContext().getSharedPreferences(PERMISSION_PREFS, 0);
                if (!permission.getBoolean("requested", false) || getPermissionState("notifications") == PermissionState.PROMPT_WITH_RATIONALE) {
                    permission.edit().putBoolean("requested", true).apply();
                    requestPermissionForAlias("notifications", call, "notificationResult");
                    return;
                }
            }
            if (enabled && !TripNotifications.allowed(getContext())) openNotificationSettings();
            respond(call, () -> TripStore.snapshot(getContext()), true);
        } catch (Exception failure) {
            call.reject("无法更改行程通知设置。");
        }
    }

    @PermissionCallback
    private void notificationResult(PluginCall call) {
        respond(call, () -> TripStore.snapshot(getContext()), true);
    }

    private void openNotificationSettings() {
        Intent settings = Build.VERSION.SDK_INT >= 26
            ? new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName())
            : new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getContext().getPackageName()));
        getActivity().startActivity(settings);
    }

    private interface SnapshotAction {
        JSONObject run() throws Exception;
    }

    private void respond(PluginCall call, SnapshotAction action, boolean schedule) {
        try {
            JSONObject state = action.run();
            if (schedule) TripCheckWorker.schedule(getContext());
            call.resolve(JSObject.fromJSONObject(state));
        } catch (Exception failure) {
            call.reject("无法更新本机行程。");
        }
    }
}
