package cloud.samlee.yeobaek

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridScope
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.AccountCircle
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.AmpStories
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.Bookmark
import androidx.compose.material.icons.outlined.BookmarkBorder
import androidx.compose.material.icons.outlined.Group
import androidx.compose.material.icons.outlined.History
import androidx.compose.material.icons.outlined.Home
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import cloud.samlee.yeobaek.engine.Book
import cloud.samlee.yeobaek.engine.Feed
import cloud.samlee.yeobaek.engine.Profile
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private data class Look(val title: String, val icon: ImageVector, val empty: String)

private const val NO_MATCH = "이 조건에 맞는 글이 없어요."
private val Feed.look
    get() = when (this) {
        Feed.HOME -> Look("홈", Icons.Outlined.Home, NO_MATCH)
        Feed.LATEST -> Look("최신", Icons.Outlined.AutoAwesome, NO_MATCH)
        Feed.FOLLOWING ->
            Look("구독", Icons.Outlined.Group, "작가 이름을 누르고 구독하면 새 책을 여기서 볼 수 있어요.")
        Feed.HISTORY -> Look("읽은 기록", Icons.Outlined.History, "읽은 글이 여기에 표시돼요.")
        Feed.LIBRARY ->
            Look("저장함", Icons.Outlined.BookmarkBorder, "다음에 읽고 싶은 글의 저장 아이콘을 눌러 보세요.")
    }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FeedScreen(
    model: Model,
    open: (String, List<String>) -> Unit,
    showAuthor: (String) -> Unit,
    publish: () -> Unit,
    showAccount: () -> Unit,
    showSettings: () -> Unit,
    showShorts: () -> Unit,
) {
    var feed by rememberSaveable { mutableStateOf(Feed.HOME) }
    var genre by rememberSaveable { mutableStateOf<String?>(null) }
    var query by rememberSaveable { mutableStateOf("") }
    var searches by rememberSaveable { mutableStateOf(false) }
    var refreshing by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val books by produceState<List<Book>?>(null, model.version, feed, genre, query) {
        value = withContext(Dispatchers.Default) { model.engine.feed(feed, genre, query) }
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    if (feed == Feed.HOME) {
                        Icon(painterResource(R.drawable.logo), "글타래")
                    } else {
                        Text(feed.look.title, fontWeight = FontWeight.Bold)
                    }
                },
                actions = {
                    IconButton({
                        searches = !searches
                        query = ""
                    }) { Icon(Icons.Outlined.Search, "검색") }
                    IconButton(publish, Modifier.testTag("publish")) { Icon(Icons.Outlined.Add, "글 올리기") }
                    IconButton(showAccount, Modifier.testTag("account")) {
                        Icon(Icons.Outlined.AccountCircle, model.account.name?.let { "$it 계정" } ?: "로그인")
                    }
                    IconButton(showSettings, Modifier.testTag("settings")) {
                        Icon(Icons.Outlined.Settings, "설정")
                    }
                },
            )
        },
        bottomBar = {
            NavigationBar {
                for (item in Feed.entries) {
                    NavigationBarItem(
                        selected = item == feed,
                        onClick = { feed = item },
                        icon = { Icon(item.look.icon, null) },
                        label = { Text(item.look.title, maxLines = 1) },
                    )
                    if (item == Feed.HOME) {
                        NavigationBarItem(
                            selected = false,
                            onClick = showShorts,
                            icon = { Icon(Icons.Outlined.AmpStories, null, Modifier.rotate(90f)) },
                            label = { Text("쇼츠", maxLines = 1) },
                            modifier = Modifier.testTag("shorts"),
                        )
                    }
                }
            }
        },
    ) { insets ->
        PullToRefreshBox(
            isRefreshing = refreshing,
            onRefresh = {
                refreshing = true
                scope.launch {
                    model.refresh()
                    refreshing = false
                }
            },
            modifier = Modifier.padding(insets).fillMaxSize(),
        ) {
            BookGrid(
                model, books.orEmpty(), open, showAuthor,
                forget = { book: Book ->
                    model.engine.forgetReading(book.id)
                    model.changed()
                }.takeIf { feed == Feed.HISTORY },
            ) {
                wide("tools") {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (model.offline) {
                            Text(
                                "오프라인이에요. 열어 본 책은 계속 읽을 수 있어요.",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        if (searches) {
                            OutlinedTextField(
                                query, { query = it }, Modifier.fillMaxWidth(),
                                placeholder = { Text("제목, 작가, 첫 문장 검색") }, singleLine = true,
                            )
                        }
                        Genres(model.engine.genres(), genre) { genre = it }
                        if (feed == Feed.FOLLOWING) {
                            val authors = remember(model.version) { model.engine.followed() }
                            Row(Modifier.horizontalScroll(rememberScrollState())) {
                                for (author in authors) TextButton({ showAuthor(author.id) }) { Text(author.name) }
                            }
                        }
                    }
                }
                if (books?.isEmpty() == true) {
                    wide("empty") {
                        Text(
                            if (genre == null && query.isBlank()) feed.look.empty else NO_MATCH,
                            Modifier.padding(vertical = 80.dp),
                            textAlign = TextAlign.Center,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun Genres(genres: List<String>, chosen: String?, choose: (String?) -> Unit) {
    Row(
        Modifier.horizontalScroll(rememberScrollState()),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        for (genre in listOf(null) + genres) {
            FilterChip(genre == chosen, { choose(genre) }, { Text(genre ?: "전체") })
        }
    }
}

private fun LazyGridScope.wide(key: String, content: @Composable () -> Unit) =
    item(key, span = { GridItemSpan(maxLineSpan) }) { content() }

@Composable
private fun BookGrid(
    model: Model,
    books: List<Book>,
    open: (String, List<String>) -> Unit,
    showAuthor: ((String) -> Unit)?,
    forget: ((Book) -> Unit)? = null,
    header: LazyGridScope.() -> Unit,
) {
    LazyVerticalGrid(
        columns = GridCells.Adaptive(150.dp),
        contentPadding = PaddingValues(16.dp, 4.dp, 16.dp, 32.dp),
        horizontalArrangement = Arrangement.spacedBy(18.dp),
        verticalArrangement = Arrangement.spacedBy(24.dp),
        modifier = Modifier.fillMaxSize(),
    ) {
        header()
        items(books, key = { it.id }) { book ->
            BookCard(model, book, { open(book.id, books.map { it.id }) }, showAuthor, forget)
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun BookCard(
    model: Model,
    book: Book,
    open: () -> Unit,
    showAuthor: ((String) -> Unit)?,
    forget: ((Book) -> Unit)?,
) {
    val context = LocalContext.current
    var menu by remember { mutableStateOf(false) }
    val status = when {
        book.finished -> "완독"
        book.progress != null -> "이어 읽기"
        else -> "${book.minutes}분"
    }
    val views = book.views?.let { "조회 $it" }
    val faint = MaterialTheme.colorScheme.onSurfaceVariant
    val small = MaterialTheme.typography.bodySmall
    Column {
        Column(
            Modifier
                .testTag("book-${book.id}")
                .semantics(mergeDescendants = true) {
                    contentDescription =
                        listOfNotNull(book.title, book.author, status, views).joinToString()
                }
                .combinedClickable(onLongClick = { menu = true }, onClick = open),
        ) {
            Cover(model, book)
            Text(
                book.title,
                Modifier.padding(top = 10.dp),
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.Bold,
            )
            DropdownMenu(menu, { menu = false }) {
                DropdownMenuItem({ Text("공유") }, {
                    menu = false
                    context.share(model.engine.bookLink(book.id))
                })
                if (forget != null) {
                    DropdownMenuItem({ Text("기록 삭제") }, {
                        menu = false
                        forget(book)
                    })
                }
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    book.author,
                    Modifier
                        .weight(1f, fill = false)
                        .then(
                            if (showAuthor == null) Modifier
                            else Modifier.clickable { showAuthor(book.authorId) },
                        )
                        .padding(vertical = 12.dp),
                    style = small,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(status, Modifier.padding(start = 8.dp), style = small, color = faint, maxLines = 1)
            }
            IconButton({ model.toggleSaved(book) }) {
                Icon(
                    if (book.saved) Icons.Outlined.Bookmark else Icons.Outlined.BookmarkBorder,
                    if (book.saved) "저장 취소" else "나중에 읽기",
                    tint = MaterialTheme.colorScheme.primary,
                )
            }
        }
        // Next to a long status, it would leave no room for the author.
        if (views != null) Text(views, style = small, color = faint)
        book.reason?.let { Text(it, style = small, color = MaterialTheme.colorScheme.primary) }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AuthorScreen(model: Model, id: String, open: (String, List<String>) -> Unit, close: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val author = remember(model.version, id) { model.engine.author(id) }
    var profile by remember(id) { mutableStateOf<Profile?>(null) }
    var genre by rememberSaveable(id) { mutableStateOf<String?>(null) }
    var query by rememberSaveable(id) { mutableStateOf("") }
    var edits by rememberSaveable(id) { mutableStateOf(false) }
    var failure by remember { mutableStateOf<String?>(null) }
    val books = remember(model.version, id, genre, query) { model.engine.works(id, genre, query) }
    // Signing in can make this the reader's own profile.
    var isMissing by remember(id) { mutableStateOf(false) }
    suspend fun load() {
        isMissing = attempt { profile = model.engine.profile(id) } != null && profile == null
    }
    LaunchedEffect(id, model.account.name) { load() }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(author?.name ?: "작가", fontWeight = FontWeight.Bold) },
                navigationIcon = {
                    IconButton(close) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, "뒤로") }
                },
                actions = {
                    IconButton({ context.share(model.engine.authorLink(id)) }) {
                        Icon(Icons.Outlined.Share, "프로필 공유")
                    }
                },
            )
        },
    ) { insets ->
        Box(Modifier.padding(insets)) {
            BookGrid(model, books, open, showAuthor = null) {
                wide("author") {
                    if (author == null) {
                        Text("공개된 작품이 없는 작가입니다.")
                        return@wide
                    }
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text(
                            author.genres.joinToString(" · ") + " / 출간작 ${author.books.size}권" +
                                if (author.fictional) " / 글타래 가상 작가" else "",
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        Text(profile?.introduction.orEmpty())
                        if (isMissing) TextButton({ scope.launch { load() } }) { Text("소개 다시 불러오기") }
                        val follow: () -> Unit = { scope.launch { failure = model.follow(author) } }
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            if (author.following) {
                                OutlinedButton(follow) { Text("구독 중") }
                            } else {
                                Button(follow) { Text("구독") }
                            }
                            if (profile?.mine == true) {
                                OutlinedButton({ edits = true }) { Text("소개 수정") }
                            }
                        }
                        failure?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                        OutlinedTextField(
                            query, { query = it }, Modifier.fillMaxWidth(),
                            placeholder = { Text("이 작가의 책 검색") }, singleLine = true,
                        )
                        Genres(model.engine.genres(), genre) { genre = it }
                        if (books.isEmpty()) {
                            Text(NO_MATCH, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                }
            }
        }
    }
    profile?.takeIf { edits }?.let { shown ->
        IntroductionDialog(model, id, shown.introduction, { edits = false }) {
            profile = shown.copy(introduction = it.trim())
            edits = false
        }
    }
}

@Composable
private fun IntroductionDialog(
    model: Model,
    author: String,
    introduction: String,
    close: () -> Unit,
    saved: (String) -> Unit,
) {
    val scope = rememberCoroutineScope()
    var text by rememberSaveable { mutableStateOf(introduction) }
    var busy by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf<String?>(null) }
    AlertDialog(
        onDismissRequest = close,
        title = { Text("작가 소개 수정") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                OutlinedTextField(
                    text, { text = it.limit(300) },
                    label = { Text("공개 작가 소개 · 300자 이내") }, minLines = 4, maxLines = 8,
                )
                failure?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            }
        },
        confirmButton = {
            TextButton({
                busy = true
                scope.launch {
                    failure = attempt { model.engine.setIntroduction(author, text) }
                    busy = false
                    if (failure == null) saved(text)
                }
            }, enabled = !busy) { Text("소개 저장") }
        },
        dismissButton = { TextButton(close) { Text("취소") } },
    )
}
