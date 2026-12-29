package cloud.samlee.yeobaek

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import cloud.samlee.yeobaek.engine.Case
import cloud.samlee.yeobaek.engine.Decision
import cloud.samlee.yeobaek.engine.Desk
import cloud.samlee.yeobaek.engine.Overview
import cloud.samlee.yeobaek.engine.OwnBook
import kotlinx.coroutines.launch

/** What the signed-in reader wrote, reported and connected. */
@Composable
fun Desk(model: Model, showAuthor: (String) -> Unit, showAdmin: () -> Unit) {
    val scope = rememberCoroutineScope()
    var desk by remember { mutableStateOf<Desk?>(null) }
    var failure by remember { mutableStateOf<String?>(null) }
    suspend fun load() {
        failure = attempt { desk = model.engine.desk() }
    }
    LaunchedEffect(model.version) { load() }

    Heading(desk?.let { "출판한 책 ${it.books.size}권" } ?: "출판한 책")
    failure?.let { Text(it, color = MaterialTheme.colorScheme.error) }
    for (book in desk?.books.orEmpty()) OwnBookCard(model, book, showAuthor)
    Button({ model.editor = Editor(null) }, Modifier.testTag("new-book")) { Text("새 글 올리기") }

    val reports = desk?.reports.orEmpty()
    if (reports.isNotEmpty()) Heading("내가 신고한 글")
    for (report in reports) Text("《${report.title}》 · ${report.created.day()} 신고 · ${report.outcome}")

    val apps = desk?.connections.orEmpty()
    if (apps.isNotEmpty()) Heading("글을 올릴 수 있는 AI 앱")
    for (app in apps) {
        Item(app.name) {
            Text("${app.host} · ${app.created.day()}에 연결")
            OutlinedButton({
                scope.launch {
                    val refused = attempt { model.engine.disconnect(app.id) }
                    load()
                    if (refused != null) failure = refused
                }
            }) { Text("연결 끊기") }
        }
    }
    if (model.account.admin) {
        OutlinedButton(showAdmin, Modifier.testTag("admin")) { Text("운영 현황과 신고 관리") }
    }
}

@Composable
private fun Heading(text: String) {
    Text(text, Modifier.padding(top = 8.dp), fontWeight = FontWeight.Bold)
}

@Composable
private fun Item(title: String, content: @Composable () -> Unit) {
    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(title, fontWeight = FontWeight.Bold)
            content()
        }
    }
}

/** Whether a book is public, why not, and what its author can do. */
@Composable
private fun OwnBookCard(model: Model, book: OwnBook, showAuthor: (String) -> Unit) {
    var removes by rememberSaveable(book.id) { mutableStateOf(false) }
    var appeals by rememberSaveable(book.id) { mutableStateOf(false) }
    val title = book.details.title
    Item(title) {
        val (since, why) = book.hiddenAt to book.hiddenReason
        Text(
            when {
                book.visible -> "공개 중"
                since != null && why != null -> "${since.day()}부터 공개 중지 · 사유: $why"
                else -> "공개 중지"
            },
        )
        book.appealedAt?.let { Text("${it.day()}에 다시 공개를 요청했어요. 검토 중이에요.") }
        FlowRow {
            TextButton({ model.editor = Editor(book) }, Modifier.testTag("edit-$title")) { Text("정보 수정") }
            if (book.visible) {
                TextButton({ showAuthor(book.authorId) }) { Text("${book.details.author} 프로필") }
            } else if (book.appealedAt == null) {
                TextButton({ appeals = true }) { Text("다시 공개 요청") }
            }
            TextButton({ removes = true }, Modifier.testTag("remove-$title")) {
                Text("삭제", color = MaterialTheme.colorScheme.error)
            }
        }
    }
    if (removes) {
        Request("책 삭제", "영구 삭제", { removes = false }, { model.engine.removeBook(book.id) }, model::changed) {
            Text("《$title》 원고와 표지를 영구 삭제합니다. 모든 독자의 저장함에서 사라지며 복구할 수 없어요.")
        }
    }
    if (appeals) {
        val browser = LocalUriHandler.current
        var reason by rememberSaveable { mutableStateOf("") }
        Request(
            "《$title》 다시 공개 요청", "다시 공개 요청", { appeals = false },
            { model.engine.appeal(book.id, reason) }, model::changed, reason.isNotBlank(),
        ) {
            Text("등록증이나 계약서 같은 자료는 문의처로 보내 주세요. 처리 순서와 기한은 안내에서 볼 수 있어요.")
            TextButton({ browser.openUri(model.engine.copyrightLink() + "#appeal") }) {
                Text("권리 침해 신고와 이의 제기 안내")
            }
            OutlinedTextField(
                reason, { reason = it.limit(500) },
                label = { Text("이 글을 공개할 권리가 있는 이유 · 500자 이내") }, minLines = 3, maxLines = 8,
            )
        }
    }
}

/** Asks before a request, and stays open to show why it failed. */
@Composable
private fun Request(
    title: String,
    action: String,
    close: () -> Unit,
    call: () -> Unit,
    done: () -> Unit,
    enabled: Boolean = true,
    content: @Composable () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf<String?>(null) }
    AlertDialog(
        onDismissRequest = close,
        title = { Text(title) },
        text = {
            Column(
                Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                content()
                failure?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            }
        },
        confirmButton = {
            TextButton({
                busy = true
                scope.launch {
                    failure = attempt(call)
                    busy = false
                    if (failure == null) {
                        close()
                        done()
                    }
                }
            }, Modifier.testTag("confirm"), enabled = enabled && !busy) { Text(action) }
        },
        dismissButton = { TextButton(close) { Text("취소") } },
    )
}

/** Numbers and reports, only for the operator. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AdminScreen(model: Model, open: (String) -> Unit, close: () -> Unit) {
    val scope = rememberCoroutineScope()
    var overview by remember { mutableStateOf<Overview?>(null) }
    var failure by remember { mutableStateOf<String?>(null) }
    var hiding by remember { mutableStateOf<Case?>(null) }
    var busy by remember { mutableStateOf(false) }
    suspend fun load() {
        failure = attempt { overview = model.engine.overview() }
    }
    fun decide(case: Case, decision: Decision) {
        busy = true
        hiding = null
        scope.launch {
            val refused = attempt { model.engine.moderate(case.book, decision) }
            model.changed()
            load()
            if (refused != null) failure = refused
            busy = false
        }
    }
    LaunchedEffect(Unit) { load() }
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("운영 현황", fontWeight = FontWeight.Bold) },
                navigationIcon = {
                    IconButton(close) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, "뒤로") }
                },
            )
        },
    ) { insets ->
        Column(
            Modifier
                .padding(insets)
                .verticalScroll(rememberScrollState())
                .padding(20.dp)
                .widthIn(max = 600.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            failure?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            val shown = overview
            if (shown == null) {
                if (failure == null) CircularProgressIndicator()
                return@Column
            }
            Text("4주 연속 활동 ${shown.retained} / 100명", fontWeight = FontWeight.Bold)
            Text("이번 주 활동 ${shown.active}명 · 회원 ${shown.users}명 · 공개 도서 ${shown.books}권")
            Heading("신고 및 공개 중지 목록")
            if (shown.cases.isEmpty()) Text("처리할 신고가 없어요.")
            for (case in shown.cases) {
                Item(case.title) {
                    Text(case.created?.let { "${it.day()} 신고 · " }.orEmpty() + case.reason)
                    case.appeal?.let { appeal ->
                        Text(case.appealedAt?.let { "${it.day()} " }.orEmpty() + "다시 공개 요청 · $appeal")
                    }
                    FlowRow {
                        if (case.visible) {
                            TextButton({ open(case.book) }) { Text("본문 확인") }
                            TextButton({ hiding = case }, enabled = !busy) { Text("공개 중지") }
                            TextButton({ decide(case, Decision.DISMISS) }, enabled = !busy) { Text("신고 종결") }
                        } else {
                            TextButton({ decide(case, Decision.RESTORE) }, enabled = !busy) { Text("다시 공개") }
                        }
                    }
                }
            }
        }
    }
    hiding?.let { case ->
        AlertDialog(
            onDismissRequest = { hiding = null },
            title = { Text("《${case.title}》 공개 중지") },
            text = {
                Column {
                    Text("사유를 고르면 작가의 계정 화면에 표시돼요.")
                    TextButton({ decide(case, Decision.HIDE_FOR_COPYRIGHT) }) { Text("저작권 침해") }
                    TextButton({ decide(case, Decision.HIDE_FOR_PRIVACY) }) { Text("명예훼손·사생활 침해") }
                    TextButton({ decide(case, Decision.HIDE_FOR_CONTENT) }) { Text("금지된 내용") }
                }
            },
            confirmButton = {},
            dismissButton = { TextButton({ hiding = null }) { Text("취소") } },
        )
    }
}
