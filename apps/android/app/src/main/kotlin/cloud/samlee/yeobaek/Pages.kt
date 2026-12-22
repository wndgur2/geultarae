package cloud.samlee.yeobaek

import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.ParagraphStyle
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.sp
import cloud.samlee.yeobaek.engine.Part

/** One part of a book, set in type and cut into pages between lines. */
class Pages(part: Part, measurer: TextMeasurer, val size: IntSize, fontSize: Float) {
    private val starts = mutableListOf<Int>()

    /** Lines [first, end) of the layout. */
    class Page(val layout: TextLayoutResult, val first: Int, val end: Int) {
        val top get() = layout.getLineTop(first)
        val bottom get() = layout.getLineBottom(end - 1)
        val text get() = layout.layoutInput.text.text
            .substring(layout.getLineStart(first), layout.getLineEnd(end - 1))
        /** Place of the first character in the part. */
        val character get() = layout.getLineStart(first)
    }

    val pages: List<Page> = buildList {
        val area = this@Pages.size
        val layout = measurer.measure(
            compose(part, fontSize, starts),
            TextStyle(fontFamily = FontFamily.Serif, fontSize = fontSize.sp),
            constraints = Constraints(maxWidth = area.width),
        )
        var first = 0
        for (line in 0 until layout.lineCount) {
            if (line > first && layout.getLineBottom(line) - layout.getLineTop(first) > area.height) {
                add(Page(layout, first, line))
                first = line
            }
        }
        add(Page(layout, first, layout.lineCount))
    }

    fun pageAt(character: Int) = pages.indexOfLast { it.character <= character }.coerceAtLeast(0)

    fun pageOf(paragraph: Int) = pageAt(starts.getOrElse(paragraph) { 0 })
}

/** By default, the first and last line of every paragraph lose their spacing. */
private val FULL_LINES = LineHeightStyle(LineHeightStyle.Alignment.Center, LineHeightStyle.Trim.None)

/** Adds the place of each paragraph to `starts`. */
private fun compose(part: Part, size: Float, starts: MutableList<Int>): AnnotatedString = buildAnnotatedString {
    fun add(text: String, scale: Float = 1f, weight: FontWeight = FontWeight.Normal, after: Float) {
        val line = if (weight == FontWeight.Bold) 1.5f else 1.9f
        withStyle(ParagraphStyle(lineHeight = (size * scale * line).sp, lineHeightStyle = FULL_LINES)) {
            withStyle(SpanStyle(fontSize = (size * scale).sp, fontWeight = weight)) { append(text) }
        }
        // An empty line of its own height separates paragraphs.
        withStyle(ParagraphStyle(lineHeight = (size * after).sp, lineHeightStyle = FULL_LINES)) {
            withStyle(SpanStyle(fontSize = (size * after / 2).sp)) { append(" ") }
        }
    }
    part.introduction?.let { add(it, scale = .85f, after = 2f) }
    part.title?.let { add(it, scale = 1.45f, weight = FontWeight.Bold, after = 1.2f) }
    for (paragraph in part.paragraphs) {
        starts += length
        add(paragraph, after = .8f)
    }
}
