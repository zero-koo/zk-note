package dev.zerokoo.zknote

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class NoteSizeTest {
    /** How many of each `isTooLong` of the web app takes between two letters. Longer, it would never take the capture. */
    private val most = mapOf(
        "a" to 499_938,
        "가" to 166_646,
        "é" to 249_969,
        "\"" to 249_969,
        "\t" to 249_969,
        "\u0001" to 83_323,
        "👩" to 124_984,
        "a\n" to 8_332,
        "\n" to 23_804,
        "가\n\n" to 6_023,
    )

    @Test
    fun `lets through what the web app takes, and no more`() {
        for ((unit, count) in most) {
            assertFalse("$count of $unit", isTooLong("x${unit.repeat(count)}x"))
            assertTrue("${count + 1} of $unit", isTooLong("x${unit.repeat(count + 1)}x"))
        }
    }

    /** Android lets 1MB through to Chrome at once, in two bytes a letter. */
    @Test
    fun `lets through no more links than reach Chrome`() {
        val links = "x".repeat(400_000) + "/".repeat(49_000)
        assertFalse(isTooLong(links))
        assertTrue(isTooLong(links + "/".repeat(1_000)))
    }
}
