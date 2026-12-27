package dev.zerokoo.zknote

private fun inOneLine(text: String) = " ${text.replace(Regex("\\s+"), " ")} "

/**
 * What another app shares, as `textOf` in src/lib/shared.ts reads it. The name of the page comes first, for it is the
 * title of a 태스크, unless the text says it already.
 */
fun sharedText(title: String?, text: String?): String {
    val (name, body) = listOf(title, text).map { it.orEmpty().replace(Regex("\\r\\n?"), "\n").trim() }
    return if (inOneLine(body).contains(inOneLine(name))) body else "$name\n$body".trim()
}

/** `text` after what is being written. */
fun addedTo(written: String, text: String): String =
    listOf(written.trimEnd(), text).filter(String::isNotEmpty).joinToString("\n\n")
