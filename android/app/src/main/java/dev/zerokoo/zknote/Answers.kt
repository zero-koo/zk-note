package dev.zerokoo.zknote

import android.annotation.SuppressLint
import android.app.Service
import android.content.Intent
import android.os.Binder
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.support.customtabs.ICustomTabsCallback
import android.support.customtabs.IPostMessageService
import androidx.browser.customtabs.PostMessageService
import androidx.core.app.AppComponentFactory

/**
 * Hears the page. The library's own passes each message on to the process that first had the session, and Chrome goes on
 * naming that one after it is gone: a new process would hear nothing until the page is closed.
 *
 * It speaks what Chrome and the library say to each other, which every version of either has to understand.
 */
@SuppressLint("RestrictedApi")
class Answers : PostMessageService() {
    private val main = Handler(Looper.getMainLooper())

    override fun onBind(intent: Intent?): IBinder = object : IPostMessageService.Stub() {
        override fun onMessageChannelReady(callback: ICustomTabsCallback?, extras: Bundle?) = Unit

        override fun getInterfaceVersion() = IPostMessageService.VERSION

        override fun onPostMessage(callback: ICustomTabsCallback?, message: String, extras: Bundle?) {
            // Any app may bind to it.
            if (packageManager.getPackagesForUid(Binder.getCallingUid())?.contains(CHROME) != true) return
            main.post { WebApp.hear(this@Answers, message) }
        }
    }
}

/** Chrome asks for the library's service by name. */
class Components : AppComponentFactory() {
    override fun instantiateServiceCompat(cl: ClassLoader, className: String, intent: Intent?): Service =
        if (className == PostMessageService::class.java.name) Answers() else super.instantiateServiceCompat(cl, className, intent)
}
