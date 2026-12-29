package cloud.samlee.yeobaek

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import cloud.samlee.yeobaek.engine.Book
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

@Composable
fun Cover(model: Model, book: Book) {
    val context = LocalContext.current.applicationContext
    val picture by produceState<ImageBitmap?>(null, book.id, book.hasCover, model.coverEdits) {
        val tile = book.tile?.toInt()
        value = withContext(Dispatchers.IO) {
            when {
                tile != null -> Artwork.tile(context, tile)
                book.hasCover -> runCatching { model.engine.cover(book.id) }.getOrNull()
                    ?.let { BitmapFactory.decodeByteArray(it, 0, it.size)?.asImageBitmap() }
                else -> null
            }
        }
    }
    Box(
        Modifier
            .fillMaxWidth()
            .aspectRatio(20 / 29f)
            .shadow(5.dp, RoundedCornerShape(4.dp))
            .background(Brush.linearGradient(listOf(hue(book, 0, .35f, .22f), hue(book, 40, .45f, .53f)))),
    ) {
        picture?.let { Image(it, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) }
        if (!book.hasCover) Lettering(book)
        book.progress?.let {
            Box(
                Modifier.align(Alignment.BottomStart).fillMaxWidth(it.toFloat()).height(4.dp)
                    .background(Color(0xFFF25B37)),
            )
        }
    }
}

private fun hue(book: Book, shift: Int, saturation: Float, lightness: Float) =
    Color.hsl(((book.hue.toInt() + shift) % 360).toFloat(), saturation, lightness)

@Composable
private fun Lettering(book: Book) {
    BoxWithConstraints(
        Modifier
            .fillMaxSize()
            .background(Brush.verticalGradient(listOf(Color.Black.copy(alpha = .62f), Color.Transparent)))
            .clearAndSetSemantics { },
    ) {
        // Part of the picture, so it follows the cover and not the text size setting.
        val width = maxWidth
        val density = LocalDensity.current
        val color = Color(0xFFFFFDF2)
        Column(
            Modifier.padding(width * .1f, width * .14f),
            verticalArrangement = Arrangement.spacedBy(width * .04f),
        ) {
            Text(
                book.title,
                color = color,
                fontFamily = FontFamily.Serif,
                fontWeight = FontWeight.Bold,
                fontSize = with(density) { (width * .13f).toSp() },
                lineHeight = 1.3.em,
                maxLines = 5,
                overflow = TextOverflow.Ellipsis,
            )
            Text(book.author, color = color, fontSize = with(density) { (width * .06f).toSp() })
        }
    }
}

private object Artwork {
    private var tiles: List<ImageBitmap>? = null

    @Synchronized
    fun tile(context: Context, n: Int): ImageBitmap? {
        val all = tiles ?: context.assets.open("feed.webp").use(BitmapFactory::decodeStream).let { sheet ->
            val (width, height) = sheet.width / 3 to sheet.height / 3
            // A few pixels less, so that neighbours don't show at the edges.
            List(9) {
                Bitmap.createBitmap(sheet, it % 3 * width + 3, it / 3 * height + 3, width - 6, height - 6)
                    .asImageBitmap()
            }
        }.also { tiles = it }
        return all.getOrNull(n)
    }
}
