package app.zknote.trial

import android.content.Context
import android.util.AtomicFile
import org.json.JSONObject
import java.io.File
import java.time.LocalDate
import java.util.UUID

/** One file for each text that the web app has not taken yet. The shape is that of `Capture` in src/lib/platform/types.ts. */
class Captures(context: Context) {
    private val dir = File(context.filesDir, "captures").apply { mkdirs() }
    private val draft = AtomicFile(File(context.filesDir, "draft.txt"))

    fun save(text: String, to: String) {
        val id = UUID.randomUUID().toString()
        val capture = JSONObject()
            .put("id", id).put("text", text).put("to", to)
            .put("date", LocalDate.now().toString()).put("at", System.currentTimeMillis())
        write(AtomicFile(File(dir, "$id.json")), capture.toString())
    }

    fun waiting(): List<JSONObject> =
        dir.listFiles { file -> file.extension == "json" }.orEmpty()
            .map { JSONObject(it.readText()) }.sortedBy { it.getLong("at") }

    fun remove(id: String) = File(dir, "${UUID.fromString(id)}.json").delete()

    var unsaved: String
        get() = if (draft.baseFile.exists()) String(draft.readFully()) else ""
        set(text) = write(draft, text)

    private fun write(file: AtomicFile, text: String) {
        val out = file.startWrite()
        out.write(text.toByteArray())
        file.finishWrite(out)
    }
}
