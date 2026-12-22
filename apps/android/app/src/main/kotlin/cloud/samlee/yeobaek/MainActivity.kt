package cloud.samlee.yeobaek

import android.content.Context
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val model = (application as YeobaekApp).model
        setContent { YeobaekTheme { Screens(model) } }
    }
}

@Composable
fun YeobaekTheme(content: @Composable () -> Unit) {
    val colors = if (isSystemInDarkTheme()) {
        darkColorScheme(
            primary = Color(0xFFA3D7BD),
            onPrimary = Color(0xFF111413),
            secondaryContainer = Color(0xFF29453A),
            onSecondaryContainer = Color(0xFFF5F6F5),
            background = Color(0xFF111413),
            onBackground = Color(0xFFF5F6F5),
            surface = Color(0xFF111413),
            onSurface = Color(0xFFF5F6F5),
            onSurfaceVariant = Color(0xFFBBC2BE),
            surfaceContainer = Color(0xFF1C211F),
            surfaceContainerHigh = Color(0xFF242A28),
            surfaceContainerHighest = Color(0xFF242A28),
        )
    } else {
        lightColorScheme(
            primary = Color(0xFF164F44),
            onPrimary = Color.White,
            secondaryContainer = Color(0xFFD9EAE3),
            onSecondaryContainer = Color(0xFF151917),
            background = Color.White,
            onBackground = Color(0xFF151917),
            surface = Color.White,
            onSurface = Color(0xFF151917),
            onSurfaceVariant = Color(0xFF626966),
            surfaceContainer = Color(0xFFF5F6F6),
            surfaceContainerHigh = Color(0xFFF1F3F3),
            surfaceContainerHighest = Color(0xFFF1F3F3),
        )
    }
    MaterialTheme(colorScheme = colors, content = content)
}

/** Feeds, with an author, the account or a book on top. */
@Composable
private fun Screens(model: Model) {
    var author by rememberSaveable { mutableStateOf<String?>(null) }
    var showsAccount by rememberSaveable { mutableStateOf(false) }
    var reading by rememberSaveable { mutableStateOf<ArrayList<String>?>(null) }
    val kept = rememberSaveableStateHolder()
    val scope = rememberCoroutineScope()
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { scope.launch { model.refresh() } }

    // The chosen book first, then the list it was chosen from.
    val open = { book: String, list: List<String> -> reading = ArrayList(listOf(book) + list) }
    val opened = reading
    val shownAuthor = author
    when {
        opened != null -> {
            val close = {
                reading = null
                model.changed()
            }
            BackHandler(onBack = close)
            ReaderScreen(model, opened.first(), opened.drop(1), close)
        }
        showsAccount -> {
            AccountScreen(model) { showsAccount = false }
        }
        shownAuthor != null -> {
            BackHandler { author = null }
            kept.SaveableStateProvider("author $shownAuthor") {
                AuthorScreen(model, shownAuthor, open) { author = null }
            }
        }
        else -> kept.SaveableStateProvider("feeds") {
            FeedScreen(model, open, { author = it }, { showsAccount = true })
        }
    }
}

fun Context.share(link: String) {
    val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, link)
    startActivity(Intent.createChooser(send, null))
}
