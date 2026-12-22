package cloud.samlee.yeobaek

import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import org.junit.BeforeClass
import org.junit.Rule
import org.junit.Test

/** Publishes, changes and removes a book on the server that `apps/test-server.sh` starts. */
@OptIn(ExperimentalTestApi::class)
class PublishingTest {
    @get:Rule val screen = createAndroidComposeRule<MainActivity>()

    @Test
    fun publishesAndManagesABook() {
        wait("publish")
        screen.onNodeWithTag("publish").performClick()
        // Publishing needs an account, and goes on after signing in.
        screen.onNodeWithTag("name").performTextInput("writer")
        screen.onNodeWithTag("password").performTextInput("only-for-tests")
        press("submit")
        wait("manuscript")
        press("manuscript")
        wait("author")
        screen.onNodeWithTag("author").performScrollTo().performTextInput("시험 작가")
        screen.capture("publish")
        screen.onNodeWithTag("submit").assertIsNotEnabled()
        press("이 원고와 표지를 무료로 공개할 권리가 있습니다.")
        press(LICENSE)
        screen.capture("publish-ready")
        press("submit")
        screen.waitUntilDoesNotExist(hasTestTag("title"), 20_000)

        screen.onNodeWithTag("account").performClick()
        wait("edit-원고")
        screen.capture("desk")
        press("edit-원고")
        screen.onNodeWithTag("title").performTextReplacement("고친 원고")
        screen.capture("edit")
        press("submit")
        wait("remove-고친 원고")
        press("remove-고친 원고")
        screen.capture("remove")
        screen.onNodeWithTag("confirm").performClick()
        screen.waitUntilDoesNotExist(hasTestTag("remove-고친 원고"), 20_000)

        press("admin")
        screen.waitUntilAtLeastOneExists(hasText("신고된 책"), 20_000)
        screen.capture("admin")
    }

    private fun wait(tag: String) = screen.waitUntilAtLeastOneExists(hasTestTag(tag), 30_000)

    private fun press(tag: String) {
        screen.onNodeWithTag(tag).performScrollTo().performClick()
    }

    companion object {
        @BeforeClass
        @JvmStatic
        fun connect() = startWith("http://127.0.0.1:4173", "# 하나\n첫 문장입니다.\n# 둘\n끝.")
    }
}
