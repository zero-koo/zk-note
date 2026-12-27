package dev.zerokoo.zknote

/** As `isTooLong` in src/lib/captured.ts, which takes nothing longer. */
private const val MAX_BYTES = 500_000

/** Whether `text` is too long for one 노트, in the shape it has there: a paragraph for each line. */
fun isTooLong(text: String): Boolean {
    val lines = text.trim().split("\n")
    val bytes = lines.sumOf { if (it.isEmpty()) EMPTY.length else FULL.length + it.sumOf(::bytesOf) }
    // With a comma after each but the last, and the two brackets around them.
    return bytes + lines.size + 1 > MAX_BYTES
}

private const val EMPTY = """{"type":"paragraph"}"""
private const val FULL = """{"type":"paragraph","content":[{"type":"text","text":""}]}"""

/** In JSON, as UTF-8. The slash is Android's: with it as one, a long list of links is more than fits through to Chrome. */
private fun bytesOf(char: Char): Int = when {
    char == '/' || char == '"' || char == '\\' || char in "\t\r\b\u000c" -> 2
    char < ' ' -> 6
    char < '\u0080' -> 1
    char < '\u0800' -> 2
    // Two of them make four.
    char.isSurrogate() -> 2
    else -> 3
}
