package cloud.samlee.yeobaek

import android.app.Application
import androidx.compose.runtime.getValue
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

    companion object {
        /** Set by tests before the first screen. */
        var siteForTests: String? = null
    }
}

/** The engine, plus what screens need to notice when its answers change. */
class Model(val engine: Engine) {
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
        engine.setSaved(book.id, !book.saved)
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
