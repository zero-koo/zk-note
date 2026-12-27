package app.zknote.trial

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.text.Editable
import android.text.TextWatcher
import android.util.Log
import android.view.Gravity
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout

/** The small window. It only writes on this device, as that of the Mac app (ADR-0045). */
class CaptureActivity : Activity() {
    private lateinit var input: EditText

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Log.i(TAG, "capture opened by ${intent.action} from $referrer")
        input = EditText(this).apply {
            hint = "떠오른 것을 적으세요"
            minLines = 3
            maxLines = 8
            gravity = Gravity.TOP
            setText(shared(intent) ?: Captures(this@CaptureActivity).unsaved)
            setSelection(text.length)
            // With each key: a process killed in front gets no onPause.
            addTextChangedListener(object : TextWatcher {
                override fun afterTextChanged(text: Editable) { Captures(context).unsaved = text.toString() }
                override fun beforeTextChanged(text: CharSequence, start: Int, count: Int, after: Int) = Unit
                override fun onTextChanged(text: CharSequence, start: Int, before: Int, count: Int) = Unit
            })
        }
        val buttons = LinearLayout(this).apply {
            gravity = Gravity.END
            addView(Button(context).apply { text = "태스크로"; setOnClickListener { save("task") } })
            addView(Button(context).apply { text = "오늘 노트에"; setOnClickListener { save("daily") } })
        }
        val pad = (16 * resources.displayMetrics.density).toInt()
        setContentView(LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad, pad, pad)
            addView(input, MATCH_PARENT, WRAP_CONTENT)
            addView(buttons, MATCH_PARENT, WRAP_CONTENT)
        })
        input.requestFocus()
    }

    private fun shared(intent: Intent): String? =
        (intent.getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT) ?: intent.getCharSequenceExtra(Intent.EXTRA_TEXT))?.toString()

    private fun save(to: String) {
        val text = input.text.toString()
        if (text.isBlank()) return finish()
        Captures(this).save(text, to)
        input.setText("")
        CaptureWidget.refresh(this)
        WebApp.connect(this) { WebApp.offer() }
        finish()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        // What is being written stays above what is shared now.
        shared(intent)?.let { input.append(if (input.text.isEmpty()) it else "\n$it") }
    }
}
