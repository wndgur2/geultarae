package cloud.samlee.yeobaek

import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithContentDescription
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
        screen.onNodeWithTag("notice").assertTextEquals("그림 1개를 넣었어요.")
        screen.capture("publish")
        screen.onNodeWithTag("submit").assertIsNotEnabled()
        press("이 원고와 표지를 무료로 공개할 권리가 있습니다.")
        press(LICENSE)
        screen.capture("publish-ready")
        press("submit")
        screen.waitUntilDoesNotExist(hasTestTag("title"), 20_000)

        val book = hasContentDescription("원고, 시험 작가", substring = true)
        screen.waitUntilAtLeastOneExists(book, 20_000)
        screen.onAllNodes(book).onFirst().performClick()
        wait("picture-0")
        screen.onNodeWithTag("picture-0").assertIsDisplayed().assertContentDescriptionEquals("등대")
        screen.capture("picture")
        screen.onNodeWithContentDescription("목록으로 돌아가기").performClick()

        screen.onNodeWithTag("account").performClick()
        wait("edit-원고")
        screen.capture("desk")
        press("edit-원고")
        screen.onNodeWithTag("title").performTextReplacement("고친 원고")
        screen.capture("edit")
        press("submit")
        screen.waitUntilDoesNotExist(hasTestTag("title"), 20_000)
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
        val node = screen.onNodeWithTag(tag)
        // The keyboard may still be sliding in, and would take the click.
        do {
            val before = node.performScrollTo().fetchSemanticsNode().boundsInRoot
            Thread.sleep(400)
            val after = node.performScrollTo().fetchSemanticsNode().boundsInRoot
        } while (before != after)
        node.performClick()
    }

    companion object {
        @BeforeClass
        @JvmStatic
        fun connect() = startWith("http://127.0.0.1:4173", "# 하나\n첫 문장입니다.\n![등대]($PICTURE)\n첫 연의 첫 줄\n첫 연의 끝줄\n\n둘째 연의 첫 줄\n둘째 연의 끝줄\n# 둘\n끝.")

        private const val PICTURE = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAHgAAABQAQMAAADoVSPKAAAABlBMVEUcXXgUMjxmS9t8AAAAx0lEQVR4nO2RsW0EMAwDz4SLdHaRAYxMomzmDTJi1nATMAX9xdfpglcjEwIPlAyvetVfa6e9gQBaRb9frRX9cXWf0Z/XPk66d+azA9Co6CUAxIquBkDncuwNMHwQ0KAAJh0BggWwEAI6MRbhDPsE4y1gQg+GErB4YJKkMutcjm1vGLaPMqMy67orr2SQ4mMmY2MzbPsEY1WY/WbTSvYkB83s1oKBE5/3iL/HR+U2Unys/IHa9c26t/uK/6Th7zx+0pp5KvG/9C88T1KeRUjCpwAAAABJRU5ErkJggg=="
    }
}
