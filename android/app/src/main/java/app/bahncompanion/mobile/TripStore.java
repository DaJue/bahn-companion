package app.bahncompanion.mobile;

import android.content.Context;
import android.content.SharedPreferences;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

final class TripStore {
    private static final String FILE = "bahn_saved_trips";
    private static final String STATE = "state";

    private TripStore() {}

    static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences(FILE, Context.MODE_PRIVATE);
    }

    private static JSONObject state(Context context) throws JSONException {
        return new JSONObject(preferences(context).getString(
            STATE, "{\"revision\":0,\"entries\":[],\"settings\":{},\"enabled\":false}"
        ));
    }

    private static void persist(Context context, JSONObject state) {
        if (!preferences(context).edit().putString(STATE, state.toString()).commit()) {
            throw new IllegalStateException("Could not save trips");
        }
    }

    private static long advance(JSONObject state) throws JSONException {
        long revision = state.optLong("revision") + 1;
        state.put("revision", revision);
        return revision;
    }

    private static String id(JSONObject entry) {
        return entry.optJSONObject("trip").optString("id");
    }

    private static List<JSONObject> entries(JSONObject state) throws JSONException {
        JSONArray array = state.getJSONArray("entries");
        List<JSONObject> entries = new ArrayList<>(array.length());
        for (int index = 0; index < array.length(); index++) entries.add(array.getJSONObject(index));
        return entries;
    }

    private static JSONObject storedEntry(JSONObject item, long version) throws JSONException {
        JSONObject trip = item.getJSONObject("trip");
        if (trip.optString("id").trim().isEmpty() || trip.optJSONArray("legs") == null || trip.getJSONArray("legs").length() == 0) {
            throw new JSONException("Invalid trip");
        }
        return new JSONObject()
            .put("trip", trip)
            .put("version", version)
            .put("from", item.optLong("from"))
            .put("until", item.optLong("until"))
            .put("checked", 0);
    }

    private static JSONObject publicState(Context context, JSONObject state) throws JSONException {
        JSONArray trips = new JSONArray();
        JSONObject versions = new JSONObject();
        for (JSONObject entry : entries(state)) {
            trips.put(entry.getJSONObject("trip"));
            versions.put(id(entry), entry.getLong("version"));
        }
        return new JSONObject()
            .put("revision", state.getLong("revision"))
            .put("trips", trips)
            .put("versions", versions)
            .put("enabled", state.optBoolean("enabled"))
            .put("allowed", TripNotifications.allowed(context));
    }

    static synchronized JSONObject initialize(Context context, JSONArray legacy, JSONObject settings) throws JSONException {
        JSONObject state = state(context);
        if (!state.optBoolean("initialized")) {
            long version = advance(state);
            JSONArray migrated = new JSONArray();
            Set<String> seen = new HashSet<>();
            if (legacy != null) {
                for (int index = 0; index < legacy.length(); index++) {
                    JSONObject item = storedEntry(legacy.getJSONObject(index), version);
                    if (seen.add(id(item))) migrated.put(item);
                }
            }
            state.put("entries", migrated).put("initialized", true);
        }
        if (settings != null && !settings.toString().equals(state.getJSONObject("settings").toString())) {
            state.put("settings", settings);
            advance(state);
        }
        persist(context, state);
        return publicState(context, state);
    }

    static synchronized JSONObject snapshot(Context context) throws JSONException {
        return publicState(context, state(context));
    }

    static synchronized JSONObject put(Context context, JSONArray incoming) throws JSONException {
        JSONObject state = state(context);
        long version = advance(state);
        JSONArray updated = new JSONArray();
        Set<String> seen = new HashSet<>();
        if (incoming != null) {
            for (int index = 0; index < incoming.length(); index++) {
                JSONObject item = storedEntry(incoming.getJSONObject(index), version);
                if (seen.add(id(item))) updated.put(item);
            }
        }
        for (JSONObject current : entries(state)) {
            if (!seen.contains(id(current)) && !current.getJSONObject("trip").optBoolean("demo")) updated.put(current);
        }
        state.put("entries", updated);
        persist(context, state);
        return publicState(context, state);
    }

    static synchronized JSONObject remove(Context context, String tripId) throws JSONException {
        JSONObject state = state(context);
        JSONArray remaining = new JSONArray();
        List<String> removed = new ArrayList<>();
        for (JSONObject item : entries(state)) {
            if (tripId == null || id(item).equals(tripId)) removed.add(id(item));
            else remaining.put(item);
        }
        if (!removed.isEmpty()) {
            state.put("entries", remaining);
            advance(state);
            persist(context, state);
            for (String id : removed) TripNotifications.cancel(context, id);
        }
        return publicState(context, state);
    }

    static synchronized JSONObject setEnabled(Context context, boolean enabled) throws JSONException {
        JSONObject state = state(context);
        state.put("enabled", enabled);
        advance(state);
        persist(context, state);
        if (!enabled) for (JSONObject entry : entries(state)) TripNotifications.cancel(context, id(entry));
        return publicState(context, state);
    }

    static synchronized boolean shouldSchedule(Context context) throws JSONException {
        JSONObject state = state(context);
        if (!state.optBoolean("enabled") || !TripNotifications.allowed(context)) return false;
        long now = System.currentTimeMillis();
        for (JSONObject entry : entries(state)) {
            if (entry.optLong("until") >= now && !entry.getJSONObject("trip").optBoolean("demo")) return true;
        }
        return false;
    }

    static synchronized JSONObject pending(Context context) throws JSONException {
        JSONObject state = state(context);
        long now = System.currentTimeMillis();
        List<JSONObject> pending = new ArrayList<>();
        if (state.optBoolean("enabled") && TripNotifications.allowed(context)) {
            for (JSONObject entry : entries(state)) {
                if (!entry.getJSONObject("trip").optBoolean("demo") && entry.optLong("from") <= now && now <= entry.optLong("until")) {
                    pending.add(entry);
                }
            }
        }
        pending.sort(Comparator.comparingLong((JSONObject item) -> item.optLong("checked")).thenComparingLong(item -> item.optLong("from")));
        return new JSONObject().put("entries", new JSONArray(pending)).put("settings", state.getJSONObject("settings"));
    }

    static synchronized boolean isActive(Context context, String tripId, long version) throws JSONException {
        JSONObject state = state(context);
        if (!state.optBoolean("enabled") || !TripNotifications.allowed(context)) return false;
        return entries(state).stream().anyMatch(entry -> id(entry).equals(tripId) && entry.optLong("version") == version);
    }

    static synchronized void checked(Context context, String tripId, long version) throws JSONException {
        JSONObject state = state(context);
        for (JSONObject entry : entries(state)) {
            if (!id(entry).equals(tripId) || entry.optLong("version") != version) continue;
            entry.put("checked", System.currentTimeMillis());
            persist(context, state);
            return;
        }
    }

    static synchronized JSONObject refresh(Context context, JSONObject update, boolean background) throws JSONException {
        JSONObject state = state(context);
        JSONArray list = state.getJSONArray("entries");
        long expected = update.getLong("version");
        String tripId = id(update);
        if (background && (!state.optBoolean("enabled") || !TripNotifications.allowed(context))) return publicState(context, state);
        for (int index = 0; index < list.length(); index++) {
            JSONObject previous = list.getJSONObject(index);
            if (!id(previous).equals(tripId) || previous.optLong("version") != expected) continue;
            JSONObject next = storedEntry(update, advance(state)).put("checked", System.currentTimeMillis());
            list.put(index, next);
            persist(context, state);
            JSONObject alert = update.optJSONObject("alert");
            if (alert != null && state.optBoolean("enabled") && next.optLong("until") >= System.currentTimeMillis()) {
                TripNotifications.show(context, tripId, alert.optString("title"), alert.optString("body"));
            }
            return publicState(context, state);
        }
        return publicState(context, state);
    }
}
