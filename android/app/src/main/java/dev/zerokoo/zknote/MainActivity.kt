package dev.zerokoo.zknote

import android.app.Activity
import android.content.Intent
import android.os.Bundle

/**
 * Behind the icon, in a task of its own that is gone again at once, so that each press comes through here. What waits is
 * taken by a page opened anew: the one there may have lost its line to the app, as Chrome lets go of it once the app's
 * process ended and Chrome itself was left. With nothing waiting that page comes back as it was.
 */
class MainActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        offerShortcuts(this)
        // As a launcher does it, which is what brings back a task and opens nothing in it.
        val page = Intent(Intent.ACTION_MAIN)
            .addCategory(Intent.CATEGORY_LAUNCHER)
            .setClass(this, PageActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
        if (Captures(filesDir).count() > 0) page.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TASK)
        startActivity(page)
        finish()
    }
}
