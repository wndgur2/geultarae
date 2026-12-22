package cloud.samlee.yeobaek

import android.graphics.Bitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.compose.ui.test.onLast
import androidx.test.platform.app.InstrumentationRegistry
import cloud.samlee.yeobaek.engine.Engine
import java.io.File
import java.util.UUID

/** Starts the app with nothing stored. Call it before the first screen. */
fun startWith(site: String, manuscript: String? = null) {
    val app = InstrumentationRegistry.getInstrumentation().targetContext.applicationContext as YeobaekApp
    app.made = lazy {
        Model(Engine(File(app.cacheDir, UUID.randomUUID().toString()).path, site))
            .also { it.manuscriptForTests = manuscript }
    }
}

fun ComposeTestRule.capture(name: String) {
    waitForIdle()
    // Gradle copies this folder to the computer after the tests.
    val folder = InstrumentationRegistry.getArguments().getString("additionalTestOutputDir") ?: return
    // A dialog has a root of its own, on top of the others.
    val image = onAllNodes(isRoot()).onLast().captureToImage().asAndroidBitmap()
    File(folder, "$name.png").outputStream().use { image.compress(Bitmap.CompressFormat.PNG, 100, it) }
}
