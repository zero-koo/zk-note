package dev.zerokoo.zknote

import org.junit.Assert.assertEquals
import org.junit.Test

class SharedTest {
    @Test
    fun `puts the name of a page before its link`() {
        assertEquals("읽을 글\nhttps://example.com/a", sharedText("읽을 글", "https://example.com/a"))
    }

    @Test
    fun `does not say twice what the text says`() {
        assertEquals("읽을 글\nhttps://example.com", sharedText("읽을 글", "읽을 글\r\nhttps://example.com"))
        assertEquals("읽을\n글", sharedText("읽을 글", "읽을\n글"))
    }

    @Test
    fun `takes a name or a text alone`() {
        assertEquals("글", sharedText(null, " 글\n"))
        assertEquals("이름", sharedText("이름", null))
        assertEquals("", sharedText(null, null))
    }

    @Test
    fun `leaves what is being written above it`() {
        assertEquals("쓰던 글\n\n공유한 글", addedTo("쓰던 글\n", "공유한 글"))
        assertEquals("공유한 글", addedTo("  ", "공유한 글"))
        assertEquals("쓰던 글", addedTo("쓰던 글", ""))
    }
}
