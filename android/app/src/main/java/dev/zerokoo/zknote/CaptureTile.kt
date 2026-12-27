package dev.zerokoo.zknote

import android.annotation.SuppressLint
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService

/** The button beside those for Wi-Fi and light. On a locked screen Android asks to unlock before the window comes. */
class CaptureTile : TileService() {
    override fun onStartListening() {
        // Until this is set the tile is grey and takes no press.
        qsTile?.apply { state = Tile.STATE_INACTIVE }?.updateTile()
    }

    @SuppressLint("StartActivityAndCollapseDeprecated")
    override fun onClick() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startActivityAndCollapse(openCapture(this))
        } else {
            @Suppress("DEPRECATION")
            startActivityAndCollapse(captureIntent(this))
        }
    }
}

private fun captureIntent(context: Context) =
    Intent(context, CaptureActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

fun openCapture(context: Context): PendingIntent =
    PendingIntent.getActivity(context, 0, captureIntent(context), PendingIntent.FLAG_IMMUTABLE)
