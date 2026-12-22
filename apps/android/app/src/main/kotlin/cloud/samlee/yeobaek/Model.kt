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
import java.text.DateFormat
import java.util.Date
import java.util.Locale

class YeobaekApp : Application() {
    /** Tests replace it before the first screen. */
    var made = lazy { Model(Engine(File(noBackupFilesDir, "engine").path, null)) }
    val model get() = made.value
    val settings by lazy { Settings(this) }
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
    private val chosenSpread = mutableStateOf(file.getBoolean("spread", true))
    private val chosenSize = mutableFloatStateOf(file.getFloat("fontSize", 19f))

    var theme: Theme
        get() = chosenTheme.value
        set(value) {
            chosenTheme.value = value
            file.edit().putString("theme", value.name).apply()
        }
    /** Two pages side by side where there is room. */
    var spread: Boolean
        get() = chosenSpread.value
        set(value) {
            chosenSpread.value = value
            file.edit().putBoolean("spread", value).apply()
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
    /** Grows when a cover was replaced under the same book. */
    var coverEdits by mutableIntStateOf(0)

    /** Kept here, so that opening a book doesn't lose the place. */
    val passages = Passages(engine)

    /** The book being published or changed. Kept here to survive a rotation. */
    var editor by mutableStateOf<Editor?>(null)

    /** Text that tests publish, as they can't choose a file. */
    var manuscriptForTests: String? = null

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

/** A time from the server as a Korean date. */
fun Long.day(): String = DateFormat.getDateInstance(DateFormat.MEDIUM, Locale.KOREAN).format(Date(this * 1000))

/** Cuts off what the server would refuse as too long. */
fun String.limit(count: Int): String =
    if (codePointCount(0, length) <= count) this else substring(0, offsetByCodePoints(0, count))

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
