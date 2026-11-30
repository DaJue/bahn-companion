package app.bahncompanion.mobile;

import android.content.Context;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.annotation.NonNull;
import androidx.webkit.WebViewAssetLoader;
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import org.json.JSONObject;
import java.io.ByteArrayInputStream;
import java.util.Collections;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

public final class TripCheckWorker extends Worker {
    private static final String JOB = "watch-saved-journeys";
    private static final String ASSET_HOST = WebViewAssetLoader.DEFAULT_DOMAIN;
    private static final String ASSET_PATH = "/assets/public/";
    private final Handler mainThread = new Handler(Looper.getMainLooper());
    private final CountDownLatch completed = new CountDownLatch(1);
    private volatile boolean successful;
    private WebView webView;

    public TripCheckWorker(@NonNull Context context, @NonNull WorkerParameters parameters) {
        super(context, parameters);
    }

    static void schedule(Context context) throws Exception {
        WorkManager scheduler = WorkManager.getInstance(context);
        if (!TripStore.shouldSchedule(context)) {
            scheduler.cancelUniqueWork(JOB);
            return;
        }
        Constraints constraints = new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build();
        PeriodicWorkRequest check = new PeriodicWorkRequest.Builder(TripCheckWorker.class, 15, TimeUnit.MINUTES)
            .setConstraints(constraints)
            .build();
        scheduler.enqueueUniquePeriodicWork(JOB, ExistingPeriodicWorkPolicy.KEEP, check);
    }

    @NonNull
    @Override
    public Result doWork() {
        Context context = getApplicationContext();
        try {
            JSONObject pending = TripStore.pending(context);
            if (pending.getJSONArray("entries").length() == 0) {
                if (!TripStore.shouldSchedule(context)) WorkManager.getInstance(context).cancelUniqueWork(JOB);
                return Result.success();
            }
            mainThread.post(() -> openChecker(context, pending));
            return completed.await(5, TimeUnit.MINUTES) && successful ? Result.success() : Result.retry();
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return Result.retry();
        } catch (Exception error) {
            return Result.retry();
        } finally {
            mainThread.post(this::releaseChecker);
        }
    }

    @Override
    public void onStopped() {
        completed.countDown();
        mainThread.post(this::releaseChecker);
    }

    private void openChecker(Context context, JSONObject pending) {
        if (isStopped()) return;
        try {
            WebViewAssetLoader assets = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(context))
                .build();
            webView = new WebView(context);
            webView.getSettings().setJavaScriptEnabled(true);
            webView.getSettings().setAllowFileAccess(false);
            webView.getSettings().setAllowContentAccess(false);
            webView.getSettings().setJavaScriptCanOpenWindowsAutomatically(false);
            webView.addJavascriptInterface(new BackgroundBridge(pending), "RailBackground");
            webView.setWebViewClient(new WebViewClient() {
                @Override
                public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                    return true;
                }

                @Override
                public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                    Uri url = request.getUrl();
                    String path = url.getPath();
                    if ("https".equals(url.getScheme()) && ASSET_HOST.equals(url.getHost()) && path != null && path.startsWith(ASSET_PATH)) {
                        WebResourceResponse asset = assets.shouldInterceptRequest(url);
                        if (asset != null) return asset;
                    }
                    return new WebResourceResponse(
                        "text/plain", "UTF-8", 403, "Forbidden", Collections.emptyMap(), new ByteArrayInputStream(new byte[0])
                    );
                }

                @Override
                public boolean onRenderProcessGone(WebView view, android.webkit.RenderProcessGoneDetail detail) {
                    completed.countDown();
                    releaseChecker();
                    return true;
                }
            });
            webView.loadUrl("https://" + ASSET_HOST + ASSET_PATH + "trip-check.html");
        } catch (RuntimeException failure) {
            completed.countDown();
        }
    }

    private void releaseChecker() {
        if (webView == null) return;
        webView.removeJavascriptInterface("RailBackground");
        webView.stopLoading();
        webView.destroy();
        webView = null;
    }

    private final class BackgroundBridge {
        private final JSONObject pending;

        BackgroundBridge(JSONObject pending) {
            this.pending = pending;
        }

        @JavascriptInterface public String read() {
            return pending.toString();
        }

        @JavascriptInterface public boolean isActive(String id, long version) {
            try {
                return !isStopped() && TripStore.isActive(getApplicationContext(), id, version);
            } catch (Exception failure) {
                return false;
            }
        }

        @JavascriptInterface public String request(String url, String options) {
            return isStopped() ? "{\"status\":499}" : TripCheckHttp.request(url, options);
        }

        @JavascriptInterface public void checked(String id, long version) {
            if (isStopped()) return;
            try {
                TripStore.checked(getApplicationContext(), id, version);
            } catch (Exception ignored) {
                // A missed check will be retried on the next scheduled run.
            }
        }

        @JavascriptInterface public void write(String update) {
            if (isStopped()) return;
            try {
                TripStore.refresh(getApplicationContext(), new JSONObject(update), true);
            } catch (Exception ignored) {
                // Keep the saved trip available for the next check.
            }
        }

        @JavascriptInterface public void finish(boolean success) {
            successful = success;
            completed.countDown();
        }
    }
}
