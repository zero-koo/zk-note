package app.zknote.trial

import android.annotation.SuppressLint
import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.util.Log
import androidx.browser.customtabs.CustomTabsCallback
import androidx.browser.customtabs.CustomTabsClient
import androidx.browser.customtabs.CustomTabsServiceConnection
import androidx.browser.customtabs.CustomTabsSession
import com.google.androidbrowserhelper.trusted.SharedPreferencesTokenStore
import androidx.browser.trusted.Token
import org.json.JSONArray
import org.json.JSONObject

const val TAG = "ZkTrial"

/** The line to the web app in Chrome. It lives as long as the process does. */
@SuppressLint("StaticFieldLeak")
object WebApp {
    private const val CHROME = "com.android.chrome"
    val ORIGIN: Uri = Uri.parse(BuildConfig.ORIGIN)
    private lateinit var context: Context
    private var session: CustomTabsSession? = null

    fun connect(anyContext: Context, onReady: (CustomTabsSession) -> Unit) {
        session?.let { return onReady(it) }
        context = anyContext.applicationContext
        SharedPreferencesTokenStore(context).store(Token.create(CHROME, context.packageManager))
        val connection = object : CustomTabsServiceConnection() {
            override fun onCustomTabsServiceConnected(name: ComponentName, client: CustomTabsClient) {
                client.warmup(0)
                // The same id gives a new process the session of the one before.
                session = client.newSession(callback, 1)
                Log.i(TAG, "session ${session != null}")
                session?.let(onReady)
            }

            override fun onServiceDisconnected(name: ComponentName) {
                Log.i(TAG, "Chrome is gone")
                session = null
            }
        }
        Log.i(TAG, "bind ${CustomTabsClient.bindCustomTabsService(context, CHROME, connection)}")
    }

    /** Hands over what waits, if the page is there to take it. */
    fun offer() {
        val captures = Captures(context).waiting()
        val message = JSONObject().put("captures", JSONArray(captures)).toString()
        Log.i(TAG, "offer ${captures.size} in ${message.length}: ${session?.postMessage(message, null)}")
    }

    fun openChannel() {
        Log.i(TAG, "channel asked: ${session?.requestPostMessageChannel(ORIGIN, ORIGIN, Bundle())}")
    }

    private val callback = object : CustomTabsCallback() {
        override fun onNavigationEvent(event: Int, extras: Bundle?) {
            Log.i(TAG, "navigation $event")
            if (event == NAVIGATION_FINISHED) openChannel()
        }

        override fun onRelationshipValidationResult(relation: Int, origin: Uri, result: Boolean, extras: Bundle?) {
            Log.i(TAG, "validated $relation $origin: $result")
        }

        override fun onMessageChannelReady(extras: Bundle?) {
            Log.i(TAG, "channel ready")
            offer()
        }

        override fun onPostMessage(message: String, extras: Bundle?) {
            Log.i(TAG, "from page: ${message.take(80)}")
            val answer = JSONObject(message)
            if (answer.has("hello")) offer()
            if (answer.has("taken")) {
                Captures(context).remove(answer.getString("taken"))
                CaptureWidget.refresh(context)
            }
        }
    }
}
