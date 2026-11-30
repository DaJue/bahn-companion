package app.bahncompanion.mobile;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SharedJourneyPlugin.class);
        registerPlugin(SavedTripsPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
