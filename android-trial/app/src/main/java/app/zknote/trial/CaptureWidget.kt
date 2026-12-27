package app.zknote.trial

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews

class CaptureWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) = refresh(context)

    companion object {
        fun refresh(context: Context) {
            val waiting = Captures(context).waiting().size
            val intent = Intent(context, CaptureActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            val views = RemoteViews(context.packageName, R.layout.widget).apply {
                setTextViewText(R.id.label, if (waiting == 0) "노트에 적기" else "노트에 적기 · 넣기 전 $waiting")
                setOnClickPendingIntent(R.id.open, PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_IMMUTABLE))
            }
            AppWidgetManager.getInstance(context).updateAppWidget(ComponentName(context, CaptureWidget::class.java), views)
        }
    }
}
