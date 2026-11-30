package app.bahncompanion.mobile;

import android.annotation.SuppressLint;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

final class TripNotifications {
    static final String OPEN_TRIP = "app.bahncompanion.mobile.OPEN_TRIP";
    static final String TRIP_ID = "tripId";
    private static final String CHANNEL = "trip-updates";
    private static final int ID = 1;

    private TripNotifications() {}

    static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel channel = new NotificationChannel(CHANNEL, "行程更新", NotificationManager.IMPORTANCE_HIGH);
            channel.setDescription("已保存铁路行程的延误、站台变更和取消");
            context.getSystemService(NotificationManager.class).createNotificationChannel(channel);
        }
    }

    static boolean allowed(Context context) {
        NotificationManagerCompat manager = NotificationManagerCompat.from(context);
        if (!manager.areNotificationsEnabled()) return false;
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel channel = context.getSystemService(NotificationManager.class).getNotificationChannel(CHANNEL);
            return channel == null || channel.getImportance() != NotificationManager.IMPORTANCE_NONE;
        }
        return true;
    }

    @SuppressLint("MissingPermission")
    static void show(Context context, String tripId, String route, String body) {
        if (route.isEmpty() || body.isEmpty()) return;
        ensureChannel(context);
        if (!allowed(context)) return;
        Intent intent = new Intent(context, MainActivity.class)
            .setAction(OPEN_TRIP)
            .setData(new Uri.Builder().scheme("bahncompanion").authority("trip").appendPath(tripId).build())
            .putExtra(TRIP_ID, tripId);
        PendingIntent open = PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        try {
            NotificationManagerCompat.from(context).notify(tripId, ID, new NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_trip_notification)
                .setContentTitle("行程更新 · " + route)
                .setContentText(body.split("\n", 2)[0])
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setContentIntent(open)
                .setAutoCancel(true)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .build());
        } catch (SecurityException ignored) {
            // Android may revoke permission between the check and delivery.
        }
    }

    static void cancel(Context context, String tripId) {
        NotificationManagerCompat.from(context).cancel(tripId, ID);
    }
}
