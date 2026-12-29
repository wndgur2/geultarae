package cloud.samlee.yeobaek

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.ParagraphStyle
import androidx.compose.ui.text.Placeholder
import androidx.compose.ui.text.PlaceholderVerticalAlign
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
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.sp
import cloud.samlee.yeobaek.engine.Paragraph
import cloud.samlee.yeobaek.engine.Part

/** One part of a book, set in type and cut into pages between lines. */
class Pages(part: Part, measurer: TextMeasurer, val size: IntSize, fontSize: Float, density: Density) {
    private val starts = mutableListOf<Int>()
    /** Where the spaces between stanzas are in the text. */
    private val gaps = mutableSetOf<Int>()
    private val pictures = mutableListOf<Pair<Paragraph.Picture, AnnotatedString.Range<Placeholder>>>()

    /** Lines [first, end) of the layout. */
    class Page(val layout: TextLayoutResult, val first: Int, val end: Int) {
        val top get() = layout.getLineTop(first)
        val bottom get() = layout.getLineBottom(end - 1)
        val text get() = layout.layoutInput.text.text
            .substring(layout.getLineStart(first), layout.getLineEnd(end - 1))
            .replace(PICTURE, "")
        /** Place of the first character in the part. */
        val character get() = layout.getLineStart(first)
    }

    val pages: List<Page> = buildList {
        val area = this@Pages.size
        val layout = measurer.measure(
            compose(part, fontSize, density),
            TextStyle(fontFamily = FontFamily.Serif, fontSize = fontSize.sp),
            placeholders = pictures.map { it.second },
            constraints = Constraints(maxWidth = area.width),
        )
        var first = 0
        for (line in 0 until layout.lineCount) {
            if (line > first && layout.getLineBottom(line) - layout.getLineTop(first) > area.height) {
                add(Page(layout, first, line))
                // The next page starts with words.
                first = if (layout.getLineStart(line) in gaps) line + 1 else line
            }
        }
        if (first < layout.lineCount) add(Page(layout, first, layout.lineCount))
    }

    fun pageAt(character: Int) = pages.indexOfLast { it.character <= character }.coerceAtLeast(0)

    fun pageOf(paragraph: Int) = pageAt(starts.getOrElse(paragraph) { 0 })

    /** The pictures of a page, with their places on it. */
    fun picturesOn(page: Page): List<Pair<Paragraph.Picture, Rect>> =
        pictures.zip(page.layout.placeholderRects).mapNotNull { (picture, place) ->
            val line = page.layout.getLineForOffset(picture.second.start)
            if (place == null || line !in page.first until page.end) return@mapNotNull null
            val corner = Offset((size.width - place.width) / 2, place.top - page.top)
            picture.first to Rect(corner, place.size)
        }

    /** Fills `starts`, `gaps` and `pictures`. */
    private fun compose(part: Part, fontSize: Float, density: Density): AnnotatedString = buildAnnotatedString {
        /** An empty line of its own height separates paragraphs. */
        fun space(height: Float) {
            withStyle(ParagraphStyle(lineHeight = (fontSize * height).sp, lineHeightStyle = FULL_LINES)) {
                withStyle(SpanStyle(fontSize = (fontSize * height / 2).sp)) { append(" ") }
            }
        }
        fun add(text: String, scale: Float = 1f, weight: FontWeight = FontWeight.Normal, after: Float) {
            val line = if (weight == FontWeight.Bold) 1.5f else 1.9f
            withStyle(ParagraphStyle(lineHeight = (fontSize * scale * line).sp, lineHeightStyle = FULL_LINES)) {
                withStyle(SpanStyle(fontSize = (fontSize * scale).sp, fontWeight = weight)) { append(text) }
            }
            space(after)
        }
        part.introduction?.let { add(it, scale = .85f, after = 2f) }
        part.title?.let { add(it, scale = 1.45f, weight = FontWeight.Bold, after = 1.2f) }
        for (paragraph in part.paragraphs) {
            starts += length
            when (paragraph) {
                // A gap is as high as an empty paragraph.
                is Paragraph.Words -> {
                    if (paragraph.gap) gaps += length + paragraph.text.length
                    add(paragraph.text, after = if (paragraph.gap) 3.5f else .8f)
                }
                is Paragraph.Picture -> {
                    val start = length
                    // Of the smallest type, so that the line is as high as the picture.
                    withStyle(ParagraphStyle()) { withStyle(SpanStyle(fontSize = 1.sp)) { append(PICTURE) } }
                    pictures += paragraph to AnnotatedString.Range(room(paragraph, density), start, length)
                    space(.8f)
                }
            }
        }
    }

    /** Room for a picture: its own size, or less to fit on a page. A web pixel is a dp. */
    private fun room(picture: Paragraph.Picture, density: Density): Placeholder = with(density) {
        val (width, height) = picture.width.toFloat() to picture.height.toFloat()
        val most = size.height - 4.sp.toPx()
        val scale = minOf(density.density, size.width / width, most / height).coerceAtLeast(0f)
        Placeholder((width * scale).toSp(), (height * scale).toSp(), PlaceholderVerticalAlign.AboveBaseline)
    }
}

/** Stands for a picture in the text. */
private const val PICTURE = "\uFFFC"

/** By default, the first and last line of every paragraph lose their spacing. */
private val FULL_LINES = LineHeightStyle(LineHeightStyle.Alignment.Center, LineHeightStyle.Trim.None)
