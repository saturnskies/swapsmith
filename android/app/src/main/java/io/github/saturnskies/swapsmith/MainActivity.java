package io.github.saturnskies.swapsmith;

import android.content.pm.ActivityInfo;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // Let the page draw under a camera cutout on the short edges, so the full-screen Life Counter has no bar there.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams attrs = getWindow().getAttributes();
            attrs.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(attrs);
        }
        // The page asks for portrait or landscape (either side, following the sensor) while the Life Counter shows, by its player count, and for free rotation elsewhere.
        getBridge().getWebView().addJavascriptInterface(new Object() {
            @JavascriptInterface
            public void setOrientation(final String orientation) {
                final int requested;
                if ("portrait".equals(orientation)) requested = ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT;
                else if ("landscape".equals(orientation)) requested = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE;
                else requested = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED;
                runOnUiThread(() -> setRequestedOrientation(requested));
            }
        }, "SwapsmithNative");
    }
}
