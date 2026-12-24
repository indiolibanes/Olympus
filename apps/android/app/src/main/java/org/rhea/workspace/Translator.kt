package org.rhea.workspace

/**
 * Portuguese screen text to English. Keys may carry `{}` where the app fills in a value. Text that
 * matches nothing stays as it is, so names typed or listed by the person are not touched.
 */
internal class Translator(table: Map<String, String>) {
    private class Pattern(val expression: Regex, val english: String, val numbersOnly: Boolean, val weight: Int)

    private val exact = table.filterKeys { !it.contains("{}") }
    private val patterns = table.filterKeys { it.contains("{}") }.mapNotNull { (key, english) ->
        val parts = key.split("{}")
        val weight = parts.sumOf { part -> part.count(Char::isLetter) }
        if (parts.all(String::isEmpty)) return@mapNotNull null
        Pattern(Regex(parts.joinToString("([\\s\\S]*?)", transform = Regex::escape)), english, weight < 4, weight)
    }.sortedByDescending { it.weight }
    private val cache = HashMap<String, String>()

    fun translate(text: String): String {
        if (text.isBlank() || text.length > 600) return text
        cache[text]?.let { return it }
        val result = whole(text, 0)
        if (cache.size > 2_000) cache.clear()
        cache[text] = result
        return result
    }

    private fun whole(text: String, depth: Int): String {
        if (depth > 3) return text
        exact[text]?.let { return it }
        matched(text, depth)?.let { return it }
        for (separator in separators) {
            if (text.contains(separator)) return text.split(separator).joinToString(separator) { whole(it, depth + 1) }
        }
        counted.matchEntire(text)?.let { found ->
            val (number, rest) = found.destructured
            exact[rest]?.let { return "$number $it" }
        }
        return text
    }

    private fun matched(text: String, depth: Int): String? {
        for (pattern in patterns) {
            val found = pattern.expression.matchEntire(text) ?: continue
            val values = found.groupValues.drop(1)
            if (pattern.numbersOnly && !values.all { number.matches(it) }) continue
            // A value spanning two facts means the pieces must be translated one by one.
            if (values.any { value -> separators.any(value::contains) }) continue
            val pieces = pattern.english.split("{}")
            return buildString {
                for ((index, piece) in pieces.withIndex()) {
                    append(piece)
                    if (index < pieces.lastIndex) append(values.getOrNull(index)?.let { whole(it, depth + 1) }.orEmpty())
                }
            }
        }
        return null
    }

    companion object {
        private val separators = listOf("\n", " · ")
        private val number = Regex("[0-9][0-9.,]*")
        private val counted = Regex("([0-9][0-9.]*) (.+)")

        fun parse(lines: Sequence<String>): Translator = Translator(lines.mapNotNull { line ->
            val tab = line.indexOf('\t')
            if (tab <= 0) null else line.substring(0, tab).unescaped() to line.substring(tab + 1).unescaped()
        }.toMap())

        private fun String.unescaped() = replace("\\n", "\n")
    }
}
