package cloud.samlee.yeobaek

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.pager.VerticalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Bookmark
import androidx.compose.material.icons.outlined.BookmarkBorder
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import cloud.samlee.yeobaek.engine.Engine
import cloud.samlee.yeobaek.engine.Passage
import cloud.samlee.yeobaek.engine.Shorts

/** Where in a book a passage begins. */
data class Place(val part: Int, val paragraph: Int)

/** Passages loaded so far, a few ahead of the reader. */
class Passages(private val engine: Engine) {
    val all = mutableStateListOf<Passage>()
    var current = 0
    var ended by mutableStateOf(false)
        private set
    var failure by mutableStateOf<String?>(null)
        private set
    private var stream: Shorts? = null

    suspend fun fill() {
        while (all.size < current + 4 && !ended && failure == null) {
            var passage: Passage? = null
            failure = attempt {
                val started = stream ?: engine.shorts()
                stream = started
                passage = started.next()
            }
            passage?.let(all::add)
            if (passage == null && failure == null) ended = true
        }
    }

    fun retry() {
        failure = null
    }

    fun restart() {
        stream = null
        current = 0
        all.clear()
        ended = false
    }
}

@Composable
fun ShortsScreen(
    model: Model,
    read: (Passage, isBeingRead: Boolean) -> Unit,
    showAuthor: (String) -> Unit,
    close: () -> Unit,
) {
    val context = LocalContext.current
    val passages = model.passages
    val stopped = passages.ended || passages.failure != null
    val pager = rememberPagerState(passages.current) { passages.all.size + if (stopped) 1 else 0 }
    LaunchedEffect(stopped) {
        snapshotFlow { pager.currentPage }.collect {
            passages.current = it
            passages.fill()
        }
    }

    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        if (passages.all.isEmpty() && !stopped) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
        }
        VerticalPager(pager, Modifier.fillMaxSize(), beyondViewportPageCount = 1) { n ->
            val passage = passages.all.getOrNull(n)
            if (passage == null) {
                Message(passages) {
                    pager.requestScrollToPage(0)
                    passages.restart()
                }
            } else {
                PassagePage(model, passage, n, read, showAuthor)
            }
        }
        Box(Modifier.safeDrawingPadding().padding(4.dp)) {
            IconButton(close) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, "쇼츠 나가기") }
            passages.all.getOrNull(pager.currentPage)?.let { passage ->
                var menu by remember { mutableStateOf(false) }
                val saved = remember(model.version, passage) { model.engine.isSaved(passage.book.id) }
                Box(Modifier.align(Alignment.TopEnd)) {
                    IconButton({ menu = true }) { Icon(Icons.Outlined.MoreVert, "대목 메뉴") }
                    DropdownMenu(menu, { menu = false }) {
                        DropdownMenuItem(
                            { Text(if (saved) "저장 취소" else "저장하기") },
                            {
                                menu = false
                                model.toggleSaved(passage.book)
                            },
                            leadingIcon = {
                                Icon(if (saved) Icons.Outlined.Bookmark else Icons.Outlined.BookmarkBorder, null)
                            },
                        )
                        DropdownMenuItem(
                            { Text("공유") },
                            {
                                menu = false
                                context.share(
                                    model.engine.passageLink(passage.book.id, passage.part, passage.paragraph),
                                )
                            },
                            leadingIcon = { Icon(Icons.Outlined.Share, null) },
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun Message(passages: Passages, restart: () -> Unit) {
    Column(
        Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surfaceContainer).padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        val failure = passages.failure
        when {
            failure != null -> {
                Text("다음 대목을 불러오지 못했어요.\n$failure", textAlign = TextAlign.Center)
                OutlinedButton(passages::retry) { Text("다시 시도") }
            }
            passages.all.isEmpty() -> Text("아직 보여 줄 대목이 없어요.")
            else -> {
                Text("준비한 대목을 모두 봤어요.")
                OutlinedButton(restart) { Text("처음부터 다시 보기") }
            }
        }
    }
}

@Composable
private fun PassagePage(
    model: Model,
    passage: Passage,
    number: Int,
    read: (Passage, Boolean) -> Unit,
    showAuthor: (String) -> Unit,
) {
    val book = remember(model.version, passage) { model.engine.book(passage.book.id) ?: passage.book }
    val isBeingRead = book.progress != null
    val dark = MaterialTheme.colorScheme.background.luminance() < .5f
    val hue = passage.hue.toFloat()
    val quiet = if (dark) Color.hsl(hue, .18f, .74f) else Color.hsl(hue, .20f, .34f)
    // Short passages get larger type.
    val size = when {
        passage.text.length <= 90 -> 29.sp
        passage.text.length <= 130 -> 26.sp
        else -> 23.sp
    }
    Box(
        Modifier
            .fillMaxSize()
            .background(if (dark) Color.hsl(hue, .34f, .14f) else Color.hsl(hue, .40f, .94f)),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            Modifier
                .safeDrawingPadding()
                .padding(26.dp, 56.dp, 26.dp, 18.dp)
                .widthIn(max = 560.dp),
            verticalArrangement = Arrangement.spacedBy(20.dp),
        ) {
            Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.CenterStart) {
                BasicText(
                    passage.text,
                    Modifier.testTag("passage-$number"),
                    style = TextStyle(
                        color = MaterialTheme.colorScheme.onBackground,
                        fontFamily = FontFamily.Serif,
                        fontWeight = FontWeight.Medium,
                        lineHeight = 1.75.em,
                    ),
                    autoSize = TextAutoSize.StepBased(minFontSize = 12.sp, maxFontSize = size, stepSize = 1.sp),
                )
            }
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Box(Modifier.width(44.dp)) { Cover(model, book) }
                Column(Modifier.weight(1f)) {
                    Text(
                        book.title,
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.Bold,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Row {
                        val small = MaterialTheme.typography.bodySmall
                        Text(
                            book.author,
                            Modifier.weight(1f, fill = false).clickable { showAuthor(book.authorId) },
                            style = small, color = quiet, maxLines = 1, overflow = TextOverflow.Ellipsis,
                        )
                        Text(
                            "  ${book.genre} · ${book.minutes}분",
                            style = small, color = quiet, maxLines = 1,
                        )
                    }
                }
                Button({ read(passage, isBeingRead) }, Modifier.testTag("read-$number")) {
                    Text(if (isBeingRead) "이어 읽기" else "읽기")
                }
            }
        }
    }
}
