package dev.zerokoo.zknote

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.view.View
import android.widget.RemoteViews

/** Opens the small window, and says how many wait. Never what they say: anyone who holds the phone sees it. */
class CaptureWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) = refresh(context)

    companion object {
        fun refresh(context: Context) {
            val count = Captures(context.filesDir).count()
            val views = RemoteViews(context.packageName, R.layout.widget).apply {
                setTextViewText(R.id.waiting, context.getString(R.string.waiting, count))
                setViewVisibility(R.id.waiting, if (count == 0) View.GONE else View.VISIBLE)
                setOnClickPendingIntent(R.id.widget, openCapture(context))
                setOnClickPendingIntent(R.id.waiting, openApp(context))
            }
            AppWidgetManager.getInstance(context).updateAppWidget(ComponentName(context, CaptureWidget::class.java), views)
        }

        private fun openApp(context: Context): PendingIntent {
            val intent = Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            return PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_IMMUTABLE)
        }
    }
}
