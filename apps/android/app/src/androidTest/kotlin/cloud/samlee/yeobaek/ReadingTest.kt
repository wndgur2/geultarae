package cloud.samlee.yeobaek

import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.isDisplayed
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.BeforeClass
import org.junit.Rule
import org.junit.Test
import java.io.File

/** Reads a built-in book without a connection. */
@OptIn(ExperimentalTestApi::class)
class ReadingTest {
    @get:Rule val screen = createAndroidComposeRule<MainActivity>()

    @Test
    fun readsAndResumes() {
        // The home feed puts suggestions first once the test of shorts has opened
        // a random book, which can move this one out of sight.
        screen.onNodeWithText("최신").performClick()
        screen.waitUntilAtLeastOneExists(hasTestTag("book-s0"), 30_000)
        capture("feed")
        screen.onNodeWithTag("book-s0").performClick()
        screen.waitUntilAtLeastOneExists(hasTestTag("page"), 20_000)
        assertTrue(description("page").contains("소리가 돌아오는 곳"))
        capture("reader")
        val first = description("page")
        screen.onNodeWithTag("next").performClick()
        screen.waitUntil(10_000) { description("page") != first }
        val second = description("page")

        screen.onNodeWithContentDescription("목록으로 돌아가기").performClick()
        // Suggestions may have moved the book out of sight on the first screen.
        screen.onNodeWithText("읽은 기록").performClick()
        screen.waitUntil(10_000) {
            screen.onAllNodes(hasTestTag("book-s0")).fetchSemanticsNodes().isNotEmpty() &&
                description("book-s0").contains("이어 읽기")
        }
        capture("history")
        screen.onNodeWithTag("book-s0").performClick()
        screen.waitUntilAtLeastOneExists(hasTestTag("page"), 20_000)
        assertEquals(second, description("page"))
    }

    @Test
    fun shortsOpenTheBookAtThePassage() {
        screen.waitUntilAtLeastOneExists(hasTestTag("shorts"), 30_000)
        screen.onNodeWithTag("shorts").performClick()
        screen.waitUntilAtLeastOneExists(hasTestTag("passage-1"), 20_000)
        capture("shorts")
        screen.onRoot().performTouchInput { swipeUp() }
        screen.waitUntil(10_000) { screen.onNodeWithTag("passage-1").isDisplayed() }
        val words = screen.onNodeWithTag("passage-1").fetchSemanticsNode().config[SemanticsProperties.Text]
            .joinToString("").letters().take(6)
        capture("shorts-next")
        screen.onNodeWithTag("read-1").performClick()
        screen.waitUntilAtLeastOneExists(hasTestTag("page"), 20_000)
        assertTrue("$words is not in ${description("page")}", description("page").letters().contains(words))
        capture("passage")

        // Leaving the book returns to the same passage.
        screen.onNodeWithContentDescription("목록으로 돌아가기").performClick()
        screen.waitUntilAtLeastOneExists(hasTestTag("passage-1"), 10_000)
        screen.onNodeWithTag("passage-1").assertIsDisplayed()
    }

    @Test
    fun settingsChangeTheTheme() {
        screen.onNodeWithTag("settings").performClick()
        screen.onNodeWithTag("theme-DARK").performClick()
        capture("settings-dark")
        screen.onNodeWithTag("theme-DARK").assertIsSelected()
        screen.onNodeWithTag("theme-LIGHT").performClick()
        capture("settings")
        screen.onNodeWithTag("theme-AUTOMATIC").performClick()
    }

    @Test
    fun accountFormNeedsInput() {
        screen.onNodeWithTag("account").performClick()
        screen.onNodeWithTag("name").assertIsDisplayed()
        screen.onNodeWithTag("submit").assertIsNotEnabled()
        capture("account")
    }

    @Test
    fun signingUpNeedsBothConsents() {
        screen.onNodeWithTag("account").performClick()
        screen.onNodeWithText("회원가입").performClick()
        screen.onNodeWithTag("name").performTextInput("reader")
        screen.onNodeWithTag("password").performTextInput("only-for-tests")
        screen.onNodeWithTag("만 14세 이상이에요.").performScrollTo().performClick()
        screen.onNodeWithTag("submit").assertIsNotEnabled()
        screen.onNodeWithTag("이용약관에 동의해요.").performScrollTo().performClick()
        screen.onNodeWithTag("submit").assertIsEnabled()
        capture("signup")
    }

    private fun description(tag: String): String =
        screen.onNodeWithTag(tag).fetchSemanticsNode().config
            .getOrNull(SemanticsProperties.ContentDescription).orEmpty().joinToString()

    private fun String.letters() = filter { !it.isWhitespace() }

    private fun capture(name: String) {
        screen.waitForIdle()
        // Gradle copies this folder to the computer after the tests.
        val folder = InstrumentationRegistry.getArguments().getString("additionalTestOutputDir") ?: return
        val image = screen.onNode(isRoot()).captureToImage().asAndroidBitmap()
        File(folder, "$name.png").outputStream().use {
            image.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it)
        }
    }

    companion object {
        @BeforeClass
        @JvmStatic
        fun disconnect() {
            YeobaekApp.siteForTests = "http://127.0.0.1:9"
        }
    }
}
