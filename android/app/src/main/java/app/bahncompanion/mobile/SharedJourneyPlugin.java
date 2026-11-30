package app.bahncompanion.mobile;

import android.content.Intent;
import android.net.Uri;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

@CapacitorPlugin(name = "SharedJourney")
public class SharedJourneyPlugin extends Plugin {
    @Override
    public void load() {
        readShare(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        readShare(intent);
    }

    @SuppressWarnings("deprecation")
    private void readShare(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return;
        JSObject data = new JSObject();
        if ("text/calendar".equals(intent.getType())) {
            Uri file = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            String calendar = readCalendar(file);
            if (calendar != null) data.put("calendar", calendar);
        }
        CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        if (!data.has("calendar") && text != null && text.length() <= 6000) data.put("link", text.toString());
        if (data.length() > 0) {
            intent.setAction(null);
            notifyListeners("received", data, true);
        }
    }

    private String readCalendar(Uri file) {
        if (file == null || !"content".equals(file.getScheme())) return null;
        try (InputStream contents = getContext().getContentResolver().openInputStream(file);
             ByteArrayOutputStream bytes = new ByteArrayOutputStream()) {
            if (contents == null) return null;
            byte[] buffer = new byte[8192];
            int count;
            while ((count = contents.read(buffer)) != -1) {
                if (bytes.size() + count > 150000) return null;
                bytes.write(buffer, 0, count);
            }
            return new String(bytes.toByteArray(), StandardCharsets.UTF_8);
        } catch (Exception ignored) {
            return null;
        }
    }
}
