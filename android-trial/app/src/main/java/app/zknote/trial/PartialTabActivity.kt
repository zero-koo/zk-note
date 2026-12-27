package app.zknote.trial

import android.app.Activity
import android.os.Bundle
import androidx.browser.customtabs.CustomTabsIntent

/** The other way tried: the web app itself in a Custom Tab of part of the height, over another app. */
class PartialTabActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (savedInstanceState != null) return
        WebApp.connect(this) { session ->
            val tab = CustomTabsIntent.Builder(session)
                .setInitialActivityHeightPx(resources.displayMetrics.heightPixels / 2).build()
            tab.intent.setPackage("com.android.chrome")
            tab.intent.data = WebApp.ORIGIN
            startActivityForResult(tab.intent, 1)
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(request: Int, result: Int, data: android.content.Intent?) = finish()
}
