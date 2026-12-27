package app.zknote.trial

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.os.Bundle
import android.util.Log
import androidx.browser.trusted.TrustedWebActivityIntentBuilder

/** Opens the web app in Chrome with no address bar. */
class MainActivity : Activity() {
    private var isOpen = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        isOpen = savedInstanceState != null
        if (isOpen) return
        if (intent.getBooleanExtra("pinWidget", false)) {
            val asked = AppWidgetManager.getInstance(this).requestPinAppWidget(ComponentName(this, CaptureWidget::class.java), null, null)
            Log.i(TAG, "pin asked: $asked")
            return
        }
        // A notice pressed, or a link to the site. Anyone may send one, so it opens nothing but the site.
        val url = intent.data?.takeIf { it.scheme == WebApp.ORIGIN.scheme && it.authority == WebApp.ORIGIN.authority } ?: WebApp.ORIGIN
        WebApp.connect(this) { session ->
            TrustedWebActivityIntentBuilder(url)
                .build(session).launchTrustedWebActivity(this)
        }
    }

    override fun onRestart() {
        super.onRestart()
        finish()
    }
}
