package app.bahncompanion.mobile;

import android.util.Base64;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Locale;
import java.util.Set;
import javax.net.ssl.HttpsURLConnection;

final class TripCheckHttp {
    private static final int MAX_RESPONSE_BYTES = 24 * 1024 * 1024;
    private static final Set<String> HOSTS = new HashSet<>(Arrays.asList(
        "www.bahn.de", "apis.deutschebahn.com", "bahnhoftafel.de",
        "developer.bahnhoftafel.de", "download.gtfs.de", "realtime.gtfs.de"
    ));

    private TripCheckHttp() {}

    static String request(String address, String serialized) {
        HttpsURLConnection connection = null;
        try {
            URL url = new URL(address);
            if (!"https".equals(url.getProtocol()) || !HOSTS.contains(url.getHost()) || url.getUserInfo() != null
                || (url.getPort() != -1 && url.getPort() != 443)) return "{\"status\":403}";
            JSONObject options = new JSONObject(serialized);
            String method = options.optString("method", "GET");
            if (!"GET".equals(method) && !"POST".equals(method)) return "{\"status\":405}";
            int timeout = Math.max(1000, Math.min(25_000, options.optInt("timeout", 8500)));
            connection = (HttpsURLConnection) url.openConnection();
            connection.setRequestMethod(method);
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(timeout);
            connection.setReadTimeout(timeout);
            JSONObject headers = options.optJSONObject("headers");
            if (headers != null) copyHeaders(connection, headers, url.getHost());
            if ("POST".equals(method) && !options.isNull("body")) {
                byte[] body = options.get("body").toString().getBytes(StandardCharsets.UTF_8);
                if (body.length > 64_000) return "{\"status\":413}";
                connection.setDoOutput(true);
                connection.setFixedLengthStreamingMode(body.length);
                try (java.io.OutputStream stream = connection.getOutputStream()) {
                    stream.write(body);
                }
            }
            int status = connection.getResponseCode();
            JSONObject result = new JSONObject().put("status", status);
            if (status >= 200 && status < 300) {
                try (InputStream stream = connection.getInputStream(); ByteArrayOutputStream bytes = new ByteArrayOutputStream()) {
                    byte[] buffer = new byte[16 * 1024];
                    int count;
                    while ((count = stream.read(buffer)) != -1) {
                        if (bytes.size() + count > MAX_RESPONSE_BYTES) return "{\"status\":413}";
                        bytes.write(buffer, 0, count);
                    }
                    byte[] raw = bytes.toByteArray();
                    result.put("data", "bytes".equals(options.optString("type"))
                        ? Base64.encodeToString(raw, Base64.NO_WRAP) : new String(raw, StandardCharsets.UTF_8));
                }
            }
            return result.toString();
        } catch (Exception failure) {
            return "{\"status\":503}";
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private static void copyHeaders(HttpsURLConnection connection, JSONObject headers, String host) {
        Iterator<String> keys = headers.keys();
        while (keys.hasNext()) {
            String name = keys.next();
            String key = name.toLowerCase(Locale.ROOT);
            if ("accept".equals(key) || "content-type".equals(key)
                || ("authorization".equals(key) && "developer.bahnhoftafel.de".equals(host))
                || (("db-api-key".equals(key) || "db-client-id".equals(key)) && "apis.deutschebahn.com".equals(host))) {
                connection.setRequestProperty(name, headers.optString(name));
            }
        }
    }
}
