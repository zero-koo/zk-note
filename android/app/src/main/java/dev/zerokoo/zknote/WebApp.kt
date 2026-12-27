package dev.zerokoo.zknote

import android.annotation.SuppressLint
import android.content.ComponentName
import android.content.Context
import android.net.Uri
import android.os.Bundle
import androidx.browser.customtabs.CustomTabsCallback
import androidx.browser.customtabs.CustomTabsClient
import androidx.browser.customtabs.CustomTabsService.RESULT_SUCCESS
import androidx.browser.customtabs.CustomTabsServiceConnection
import androidx.browser.customtabs.CustomTabsSession
import androidx.browser.trusted.Token
import androidx.core.content.edit
import androidx.core.net.toUri
import com.google.androidbrowserhelper.trusted.SharedPreferencesTokenStore
import org.json.JSONException
import org.json.JSONObject

/** No other browser has the login and the edits that wait in Chrome. */
const val CHROME = "com.android.chrome"

/**
 * The line to the web app in Chrome, for as long as the process lives. What is said on it is in src/lib/android-app.ts.
 * All of it is on the main thread.
 */
@SuppressLint("StaticFieldLeak")
object WebApp {
    val origin: Uri = BuildConfig.ORIGIN.toUri()

    private lateinit var context: Context
    private var connection: CustomTabsServiceConnection? = null
    private var chrome: CustomTabsClient? = null
    private var session: CustomTabsSession? = null
    private val waiting = mutableListOf<() -> Unit>()

    /**
     * A session for a page about to be opened, or null where Chrome is not there to be had. Always another: in one that
     * had a channel before, Chrome gives a page none after its first navigation.
     */
    fun open(from: Context, then: (CustomTabsSession?) -> Unit) = connect(from) {
        numbers.edit { putInt(NUMBER, number + 1) }
        join()
        then(session)
    }

    /** Hands over what waits, if the web app is open. If it is not, it asks once it is. */
    fun handOver(from: Context) = connect(from) {
        if (!offer()) openChannel()
    }

    /** What the page says. It comes through `Answers`. */
    fun hear(from: Context, message: String) {
        val said = try {
            JSONObject(message)
        } catch (_: JSONException) {
            return
        }
        val captures = Captures(from.filesDir)
        said.optString("open").takeIf(String::isNotEmpty)?.let {
            captures.claim(it)
            connect(from) { offer() }
        }
        said.optString("taken").takeIf(String::isNotEmpty)?.let {
            captures.remove(it)
            CaptureWidget.refresh(from)
        }
    }

    private fun connect(from: Context, then: () -> Unit) {
        context = from.applicationContext
        if (chrome != null) return then()
        waiting += then
        if (connection != null) return
        val token = Token.create(CHROME, context.packageManager) ?: return answer()
        // Chrome alone may show notices as this app's.
        SharedPreferencesTokenStore(context).store(token)
        val next = Connection()
        connection = next
        if (!CustomTabsClient.bindCustomTabsService(context, CHROME, next)) drop()
    }

    private fun answer() {
        val asked = waiting.toList()
        waiting.clear()
        for (then in asked) then()
    }

    private fun drop() {
        connection?.let(context::unbindService)
        connection = null
        chrome = null
        session = null
        answer()
    }

    private const val NUMBER = "number"
    private val numbers get() = context.getSharedPreferences("session", Context.MODE_PRIVATE)
    private val number get() = numbers.getInt(NUMBER, 0)

    /** By its number a new process has the page that the one before opened. */
    private fun join() {
        session = chrome?.newSession(Callback, number)
    }

    /** False if no page heard it. One at a time: Android lets no more than 1MB through at once. */
    private fun offer(): Boolean {
        val captures = Captures(context.filesDir)
        val owner = captures.owner ?: return false
        return captures.of(owner).all {
            session?.postMessage(JSONObject().put("capture", it).toString(), null) == RESULT_SUCCESS
        }
    }

    private fun openChannel() {
        session?.requestPostMessageChannel(origin, origin, Bundle())
    }

    private class Connection : CustomTabsServiceConnection() {
        override fun onCustomTabsServiceConnected(name: ComponentName, client: CustomTabsClient) {
            client.warmup(0)
            chrome = client
            join()
            answer()
        }

        /** Chrome is gone, and Android connects again by itself when it is back. */
        override fun onServiceDisconnected(name: ComponentName) {
            chrome = null
            session = null
        }

        /** It was updated, and does not come back to this one. */
        override fun onBindingDied(name: ComponentName) = drop()
    }

    private object Callback : CustomTabsCallback() {
        /** The channel was that of the page before. */
        override fun onNavigationEvent(event: Int, extras: Bundle?) {
            if (event == NAVIGATION_FINISHED) openChannel()
        }
    }
}
