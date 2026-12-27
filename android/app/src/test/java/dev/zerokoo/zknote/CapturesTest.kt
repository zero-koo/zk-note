package dev.zerokoo.zknote

import java.io.File
import java.time.LocalDate
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class CapturesTest {
    @get:Rule
    val folder = TemporaryFolder()

    /** As a new process finds it. */
    private fun captures() = Captures(folder.root)

    private fun write(text: String, to: Target = Target.daily): Draft =
        captures().draft().copy(text = text, to = to).also { captures().save(it) }

    private fun texts(userId: String) = captures().of(userId).map { it.getString("text") }

    @Test
    fun `keeps what is being written, and its id, when the app is closed`() {
        val draft = captures().draft().copy(text = "쓰던 글", to = Target.task)
        captures().keep(draft)
        assertEquals(draft, captures().draft())
    }

    @Test
    fun `hands over what the web app reads`() {
        captures().claim("user")
        val draft = write("우유 사기\n두 개", Target.task)
        val capture = captures().of("user").single()
        assertEquals(setOf("id", "text", "to", "date", "at", "userId"), capture.keys().asSequence().toSet())
        assertEquals(draft.id, capture.getString("id"))
        assertEquals("우유 사기\n두 개", capture.getString("text"))
        assertEquals("task", capture.getString("to"))
        assertEquals(LocalDate.now().toString(), capture.getString("date"))
        assertEquals("user", capture.getString("userId"))
    }

    @Test
    fun `starts anew after saving, with the same target`() {
        val saved = write("하나", Target.task)
        val next = captures().draft()
        assertEquals("", next.text)
        assertEquals(Target.task, next.to)
        assertNotEquals(saved.id, next.id)
    }

    @Test
    fun `is one capture when it is saved again after the app was closed in the middle`() {
        captures().claim("user")
        val draft = write("하나")
        captures().save(draft)
        assertEquals(listOf("하나"), texts("user"))
    }

    @Test
    fun `keeps a capture until it is taken`() {
        captures().claim("user")
        val first = write("하나")
        write("둘")
        assertEquals(2, captures().count())
        captures().remove(first.id)
        assertEquals(listOf("둘"), texts("user"))
        captures().remove(first.id)
        assertEquals(1, captures().count())
    }

    @Test
    fun `gives what was written before any login to the first who logs in`() {
        write("로그인 전")
        captures().keep(captures().draft().copy(text = "쓰던 글"))
        captures().claim("first")
        captures().claim("second")
        assertEquals(listOf("로그인 전"), texts("first"))
        assertEquals(emptyList<String>(), texts("second"))
        assertEquals("", captures().draft().text)
        captures().claim("first")
        assertEquals("쓰던 글", captures().draft().text)
    }

    @Test
    fun `touches no file but its own, whatever the page says`() {
        val other = File(folder.root, "other.json").apply { writeText("{}") }
        captures().remove("../other")
        assertEquals(true, other.exists())
        captures().claim("../../user")
        assertNull(captures().owner)
    }

    @Test
    fun `passes over a file it cannot read`() {
        captures().claim("user")
        write("하나")
        folder.root.resolve("captures/broken.json").writeText("{")
        folder.root.resolve("drafts/user.json").writeText("")
        assertEquals(listOf("하나"), texts("user"))
        assertEquals("", captures().draft().text)
    }

    @Test
    fun `writes any letter as it is`() {
        captures().claim("user")
        val text = "\"따옴표\" \\ </script> \u0001 👩‍👧 한글"
        write(text)
        val sent = JSONObject().put("capture", captures().of("user").single()).toString()
        assertEquals(text, JSONObject(sent).getJSONObject("capture").getString("text"))
    }
}
