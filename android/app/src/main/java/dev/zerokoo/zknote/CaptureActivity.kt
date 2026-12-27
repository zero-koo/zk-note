package dev.zerokoo.zknote

import android.app.Activity
import android.content.Intent
import android.content.res.Configuration
import android.os.Bundle
import android.view.View
import android.view.WindowManager.LayoutParams.WRAP_CONTENT
import android.widget.Button
import android.widget.EditText
import android.widget.RadioButton
import android.widget.TextView
import androidx.core.widget.doAfterTextChanged
import java.io.IOException

/** The small window over another app: the 빠른 캡처 of the phone (DESIGN.md). It writes on this device alone (ADR-0057). */
class CaptureActivity : Activity() {
    private lateinit var captures: Captures
    private lateinit var draft: Draft
    private lateinit var input: EditText

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.capture)
        fit()
        captures = Captures(filesDir)
        draft = captures.draft()
        input = findViewById(R.id.input)
        if (savedInstanceState == null) take(intent)
        show()

        input.doAfterTextChanged {
            // The keyboard may still have a word to finish in what was saved.
            if (!isFinishing) change(draft.copy(text = it.toString()))
        }
        for ((id, to) in segments) {
            findViewById<View>(id).setOnClickListener { change(draft.copy(to = to)) }
        }
        findViewById<View>(R.id.save).setOnClickListener { save() }
        input.requestFocus()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        take(intent)
        show()
    }

    /** Folded or opened, with the keyboard in the middle of a letter. */
    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        fit()
    }

    private fun fit() {
        val screen = resources.displayMetrics
        val width = minOf((screen.widthPixels * 0.92).toInt(), (480 * screen.density).toInt())
        window.setLayout(width, WRAP_CONTENT)
    }

    /** What another app shares comes after what is being written. */
    private fun take(intent: Intent) {
        val text = intent.getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT) ?: intent.getCharSequenceExtra(Intent.EXTRA_TEXT)
        val shared = sharedText(intent.getCharSequenceExtra(Intent.EXTRA_SUBJECT)?.toString(), text?.toString())
        val to = Target.entries.find { it.name == intent.getStringExtra(EXTRA_TO) }
        if (shared == "" && to == null) return
        change(draft.copy(text = addedTo(draft.text, shared), to = to ?: draft.to))
    }

    private fun show() {
        input.setText(draft.text)
        input.setSelection(input.length())
        showControls()
    }

    private fun showControls() {
        input.setHint(if (draft.to == Target.task) R.string.hint_task else R.string.hint_daily)
        findViewById<Button>(R.id.save).isEnabled = draft.text.isNotBlank()
        for ((id, to) in segments) {
            findViewById<RadioButton>(id).apply {
                isChecked = to == draft.to
                typeface = resources.getFont(if (isChecked) R.font.pretendard_semibold else R.font.pretendard)
            }
        }
    }

    private fun change(next: Draft) {
        draft = next
        showControls()
        tell(if (isWritten { captures.keep(next) }) null else R.string.not_kept)
    }

    private fun save() {
        if (isTooLong(draft.text)) return tell(R.string.too_long)
        if (!isWritten { captures.save(draft) }) return tell(R.string.not_kept)
        finish()
        CaptureWidget.refresh(this)
        WebApp.handOver(this)
    }

    private fun tell(problem: Int?) {
        findViewById<TextView>(R.id.problem).apply {
            visibility = if (problem == null) View.GONE else View.VISIBLE
            problem?.let(::setText)
        }
    }

    /** False when the disk is full. */
    private fun isWritten(write: () -> Unit): Boolean =
        try {
            write()
            true
        } catch (_: IOException) {
            false
        }

    companion object {
        /** The name of a `Target`. */
        const val EXTRA_TO = "to"

        private val segments = mapOf(R.id.to_daily to Target.daily, R.id.to_task to Target.task)
    }
}
