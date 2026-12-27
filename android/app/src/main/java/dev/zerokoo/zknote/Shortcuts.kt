package dev.zerokoo.zknote

import android.content.Context
import android.content.Intent
import android.content.pm.ShortcutInfo
import android.content.pm.ShortcutManager
import android.graphics.drawable.Icon

/** What a long press on the icon offers: that of public/manifest.webmanifest, with a 태스크 written in the small window. */
fun offerShortcuts(context: Context) {
    fun page(path: String) = Intent(Intent.ACTION_VIEW, WebApp.origin.buildUpon().path(path).build(), context, PageActivity::class.java)
    val task = Intent(Intent.ACTION_VIEW, null, context, CaptureActivity::class.java).putExtra(CaptureActivity.EXTRA_TO, Target.task.name)
    context.getSystemService(ShortcutManager::class.java).dynamicShortcuts = listOf(
        Triple(R.string.new_note, R.drawable.shortcut_note, page("/new-note")),
        Triple(R.string.new_task, R.drawable.shortcut_task, task),
        Triple(R.string.to_daily, R.drawable.shortcut_daily, page("/daily")),
    ).mapIndexed { rank, (label, icon, intent) ->
        ShortcutInfo.Builder(context, intent.component!!.className + intent.data)
            .setShortLabel(context.getString(label))
            .setIcon(Icon.createWithResource(context, icon))
            .setIntent(intent)
            .setRank(rank)
            .build()
    }
}
