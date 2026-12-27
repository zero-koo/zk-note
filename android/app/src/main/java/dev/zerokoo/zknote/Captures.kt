package dev.zerokoo.zknote

import java.io.File
import java.io.FileOutputStream
import java.nio.file.Files
import java.nio.file.StandardCopyOption.ATOMIC_MOVE
import java.nio.file.StandardCopyOption.REPLACE_EXISTING
import java.time.LocalDate
import java.util.UUID
import org.json.JSONException
import org.json.JSONObject

/** Where a capture goes. `name` is what the web app calls it. */
enum class Target { daily, task }

/** What is in the small window. It has its id from the start, so that saved twice it is still one. */
data class Draft(val id: String, val text: String, val to: Target)

/**
 * What was written and the web app has not taken yet, one file for each (ADR-0057). The shape is that of `Capture` in
 * src/lib/platform/types.ts, and whose it is.
 */
class Captures(private val dir: File) {
    private val saved = dir.resolve("captures")
    private val drafts = dir.resolve("drafts")
    private val ownerFile = dir.resolve("owner")

    init {
        saved.mkdirs()
        drafts.mkdirs()
    }

    /** Who logged in last, as the web app said. Null until somebody has. */
    val owner: String?
        get() = ownerFile.takeIf(File::exists)?.readText()

    /** `userId` is logged in now. What was written before anybody was is theirs. */
    fun claim(userId: String) {
        if (!ID.matches(userId) || userId == owner) return
        if (owner == null) {
            for (file in savedFiles()) {
                read(file)?.let { write(file, it.put("userId", userId)) }
            }
            draftFile(null).takeIf(File::exists)?.let { move(it, draftFile(userId)) }
        }
        write(ownerFile, userId)
    }

    fun draft(): Draft {
        val kept = read(draftFile(owner)) ?: JSONObject()
        val to = Target.entries.find { it.name == kept.optString("to") } ?: Target.daily
        return Draft(kept.optString("id").ifEmpty { newId() }, kept.optString("text"), to)
    }

    /** With each key, and so without waiting for the disk: that is for a phone that loses power, not for an app that is closed. */
    fun keep(draft: Draft) = write(draftFile(owner), json(draft), isForPower = false)

    /** The draft becomes the capture by its name alone: closed at any moment, the app has it once. */
    fun save(draft: Draft) {
        val owner = owner
        val file = draftFile(owner)
        val capture = json(draft)
            .put("date", LocalDate.now().toString())
            .put("at", System.currentTimeMillis())
            .putOpt("userId", owner)
        write(file, capture)
        move(file, saved.resolve("${draft.id}.json"))
        keep(Draft(newId(), "", draft.to))
    }

    /** Oldest first. */
    fun of(userId: String): List<JSONObject> =
        savedFiles().mapNotNull(::read).filter { it.optString("userId") == userId }.sortedBy { it.optLong("at") }

    /** Whoever's they are. */
    fun count(): Int = savedFiles().size

    fun remove(id: String) {
        if (ID.matches(id)) saved.resolve("$id.json").delete()
    }

    private fun savedFiles() = saved.listFiles { file -> file.extension == "json" }.orEmpty().toList()

    private fun draftFile(owner: String?) = drafts.resolve("${owner ?: "nobody"}.json")

    private fun json(draft: Draft) =
        JSONObject().put("id", draft.id).put("text", draft.text).put("to", draft.to.name)

    private fun read(file: File): JSONObject? =
        try {
            file.takeIf(File::exists)?.let { JSONObject(it.readText()) }
        } catch (_: JSONException) {
            null
        }

    private fun write(file: File, value: Any, isForPower: Boolean = true) {
        val next = dir.resolve("next")
        FileOutputStream(next).use {
            it.write(value.toString().toByteArray())
            if (isForPower) it.fd.sync()
        }
        move(next, file)
    }

    private fun move(from: File, to: File) {
        Files.move(from.toPath(), to.toPath(), ATOMIC_MOVE, REPLACE_EXISTING)
    }

    private companion object {
        /** It names a file. */
        val ID = Regex("[\\w-]{1,64}")

        fun newId() = UUID.randomUUID().toString()
    }
}
