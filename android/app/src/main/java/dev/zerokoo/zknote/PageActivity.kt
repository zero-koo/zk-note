package dev.zerokoo.zknote

import android.app.Activity
import android.os.Bundle
import android.widget.Toast
import androidx.browser.customtabs.CustomTabColorSchemeParams
import androidx.browser.customtabs.CustomTabsIntent.COLOR_SCHEME_DARK
import androidx.browser.customtabs.CustomTabsIntent.COLOR_SCHEME_LIGHT
import androidx.browser.customtabs.CustomTabsIntent.COLOR_SCHEME_SYSTEM
import androidx.browser.customtabs.CustomTabsSession
import androidx.browser.trusted.TrustedWebActivityIntentBuilder

/**
 * Opens the web app in Chrome without its address bar, in the task that is this app's. It does not stay under it: Android
 * tells one that does the same thing when the web app was closed and when Chrome was updated, and the next press of the
 * icon would open nothing.
 */
class PageActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WebApp.open(this) { session ->
            if (isFinishing || isDestroyed) return@open
            if (session == null) Toast.makeText(this, R.string.no_chrome, Toast.LENGTH_LONG).show() else show(session)
            finish()
        }
    }

    private fun show(session: CustomTabsSession) {
        // From a notice, a shortcut or a link. Anyone may send one, and it opens nothing but the site.
        val link = intent.data?.takeIf { it.scheme == WebApp.origin.scheme && it.authority == WebApp.origin.authority }
        TrustedWebActivityIntentBuilder(link ?: WebApp.origin)
            .setColorScheme(COLOR_SCHEME_SYSTEM)
            .setColorSchemeParams(COLOR_SCHEME_LIGHT, bars(R.color.canvas_light))
            .setColorSchemeParams(COLOR_SCHEME_DARK, bars(R.color.canvas_dark))
            .build(session)
            .launchTrustedWebActivity(this)
    }

    private fun bars(color: Int) =
        CustomTabColorSchemeParams.Builder().setToolbarColor(getColor(color)).setNavigationBarColor(getColor(color)).build()
}
