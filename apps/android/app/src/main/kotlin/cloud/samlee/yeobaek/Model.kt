package cloud.samlee.yeobaek

import android.app.Application
import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import cloud.samlee.yeobaek.engine.Author
import cloud.samlee.yeobaek.engine.Book
import cloud.samlee.yeobaek.engine.Engine
import cloud.samlee.yeobaek.engine.EngineException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

class YeobaekApp : Application() {
    val model by lazy {
        Model(Engine(File(noBackupFilesDir, "engine").path, siteForTests))
    }
    val settings by lazy { Settings(this) }

    companion object {
        /** Set by tests before the first screen. */
        var siteForTests: String? = null
    }
}

enum class Theme(val title: String, val dark: Boolean?) {
    AUTOMATIC("자동", null),
    LIGHT("밝게", false),
    DARK("어둡게", true),
}

/** What the reader chose for this device. */
class Settings(context: Context) {
    private val file = context.getSharedPreferences("reader", 0)
    private val chosenTheme = mutableStateOf(
        Theme.entries.find { it.name == file.getString("theme", null) } ?: Theme.AUTOMATIC,
    )
    private val chosenSize = mutableFloatStateOf(file.getFloat("fontSize", 19f))

    var theme: Theme
        get() = chosenTheme.value
        set(value) {
            chosenTheme.value = value
            file.edit().putString("theme", value.name).apply()
        }
    var fontSize: Float
        get() = chosenSize.floatValue
        set(value) {
            chosenSize.floatValue = value.coerceIn(SIZES)
            file.edit().putFloat("fontSize", chosenSize.floatValue).apply()
        }

    companion object {
        val SIZES = 15f..31f
        const val STEP = 2f
    }
}

val Context.settings get() = (applicationContext as YeobaekApp).settings

/** The engine, plus what screens need to notice when its answers change. */
class Model(val engine: Engine) {
    /** Kept here, so that opening a book doesn't lose the place. */
    val passages = Passages(engine)

    var account by mutableStateOf(engine.account())
        private set

    /** Grows whenever feeds may look different. */
    var version by mutableIntStateOf(0)
        private set
    var offline by mutableStateOf(false)
        private set

    fun changed() {
        account = engine.account()
        version++
    }

    suspend fun refresh() {
        offline = attempt { engine.refresh() } != null
        changed()
    }

    fun toggleSaved(book: Book) {
        engine.setSaved(book.id, !engine.isSaved(book.id))
        changed()
    }

    /** Null, or why it failed. */
    suspend fun follow(author: Author): String? {
        val failure = attempt { engine.follow(author.id, !author.following) }
        changed()
        return failure
    }
}

/** Runs an engine call that may wait for the network. Null, or why it failed. */
suspend fun attempt(call: () -> Unit): String? = withContext(Dispatchers.IO) {
    try {
        call()
        null
    } catch (e: EngineException) {
        // The engine words its errors for readers.
        e.message.orEmpty()
    }
}
