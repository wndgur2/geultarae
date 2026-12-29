package cloud.samlee.yeobaek

import android.graphics.BitmapFactory
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.List
import androidx.compose.material.icons.outlined.Bookmark
import androidx.compose.material.icons.outlined.BookmarkBorder
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.TextDecrease
import androidx.compose.material.icons.outlined.TextIncrease
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.hideFromAccessibility
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.round
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import cloud.samlee.yeobaek.engine.Book
import cloud.samlee.yeobaek.engine.Paragraph
import cloud.samlee.yeobaek.engine.Part
import cloud.samlee.yeobaek.engine.Volume
import kotlin.math.abs
import kotlin.math.ceil
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
fun ReaderScreen(model: Model, start: String, list: List<String>, place: Place?, close: () -> Unit) {
    val context = LocalContext.current
    val density = LocalDensity.current
    val scope = rememberCoroutineScope()
    val measurer = rememberTextMeasurer(cacheSize = 0)
    val settings = context.settings
    val fontSize = settings.fontSize
    var book by rememberSaveable { mutableStateOf(start) }
    var volume by remember { mutableStateOf<Volume?>(null) }
    var number by remember { mutableIntStateOf(0) }
    var part by remember { mutableStateOf<Part?>(null) }
    var area by remember { mutableStateOf(IntSize.Zero) }
    var pages by remember { mutableStateOf<Pages?>(null) }
    var page by remember { mutableIntStateOf(0) }
    /** Where to go once the part is laid out, as a fraction of it. */
    var arrival by remember { mutableStateOf<Double?>(null) }
    /** Goes before `arrival`. Only the first book opens at a passage, and only once. */
    var paragraph by remember { mutableStateOf<Int?>(null) }
    var placed by rememberSaveable { mutableStateOf(place == null) }
    var quiet by rememberSaveable { mutableStateOf(false) }
    var saved by remember { mutableStateOf(false) }
    var finished by remember { mutableStateOf(false) }
    var next by remember { mutableStateOf<Book?>(null) }
    var reports by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf<String?>(null) }

    val gap = with(density) { 56.dp.roundToPx() }
    val wide = with(density) { area.width.toDp() } >= 760.dp
    val columns = if (wide && settings.spread) 2 else 1

    fun show(target: Int) {
        val shown = pages ?: return
        page = target - target % columns
        model.engine.turn(book, number.toUInt(), target.toDouble() / shown.pages.size)
    }
    suspend fun load(n: Int, offset: Double) {
        var loaded: Part? = null
        failure = attempt { loaded = model.engine.part(book, n.toUInt()) }
        loaded?.let {
            number = n
            arrival = offset
            part = it
        }
    }
    fun turn(step: Int) {
        val shown = pages ?: return
        val count = volume?.count?.toInt() ?: return
        if (finished) return
        val target = page + step * columns
        when {
            target in shown.pages.indices -> show(target)
            step < 0 -> if (number > 0) scope.launch { load(number - 1, 1.0) }
            number + 1 < count -> scope.launch { load(number + 1, 0.0) }
            else -> {
                model.engine.finish(book)
                next = model.engine.next(book, list)
                model.changed()
                finished = true
            }
        }
    }

    LaunchedEffect(book) {
        volume = null
        part = null
        pages = null
        var opened: Volume? = null
        failure = attempt { opened = model.engine.open(book) }
        opened?.let {
            volume = it
            saved = model.engine.isSaved(book)
            if (place != null && !placed) {
                paragraph = place.paragraph
                load(place.part, 0.0)
            } else {
                load(it.part.toInt(), it.offset)
            }
        }
    }
    // Lays out a new part, or the same one after its page changed shape.
    LaunchedEffect(part, area, columns, fontSize, density.fontScale) {
        val text = part ?: return@LaunchedEffect
        if (area.width == 0 || area.height == 0) return@LaunchedEffect
        val character = pages?.pages?.getOrNull(page)?.character ?: 0
        val width = (area.width - gap * (columns - 1)) / columns
        val changed = Pages(text, measurer, IntSize(width, area.height), fontSize, density)
        pages = changed
        val (offset, passage) = arrival to paragraph
        arrival = null
        paragraph = null
        placed = true
        show(
            when {
                passage != null -> changed.pageOf(passage)
                offset == null -> changed.pageAt(character)
                else -> (offset * changed.pages.size + 1e-8).toInt().coerceAtMost(changed.pages.size - 1)
            },
        )
    }
    val lifecycle = LocalLifecycleOwner.current
    LaunchedEffect(volume) {
        val id = volume?.id ?: return@LaunchedEffect
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            delay(10_000)
            model.engine.settle(id)
        }
    }

    val keys = remember { FocusRequester() }
    LaunchedEffect(Unit) { keys.requestFocus() }
    val turnPage by rememberUpdatedState(::turn)
    val hidden = if (quiet) Modifier.alpha(0f).semantics { hideFromAccessibility() } else Modifier
    val shown = pages
    val total = shown?.pages?.size ?: 1
    val end = minOf(page + columns, total)
    val tilt = remember(book) { mutableStateOf(0f) }
    val progress = (number + end.toFloat() / total) / (volume?.count?.toInt() ?: 1)

    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        Column(
            Modifier
                .safeDrawingPadding()
                .focusRequester(keys)
                .focusable()
                .onKeyEvent {
                    val step = when (it.key) {
                        Key.DirectionRight, Key.Spacebar, Key.PageDown -> 1
                        Key.DirectionLeft, Key.PageUp -> -1
                        else -> 0
                    }
                    if (step != 0 && it.type == KeyEventType.KeyDown) turn(step)
                    step != 0
                },
        ) {
            Row(hidden.padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(close, enabled = !quiet) {
                    Icon(Icons.AutoMirrored.Outlined.ArrowBack, "목록으로 돌아가기")
                }
                Menu({ Icon(Icons.AutoMirrored.Outlined.List, "목차") }, !quiet) { dismiss ->
                    for (chapter in volume?.chapters.orEmpty()) {
                        DropdownMenuItem({ Text(chapter.title) }, {
                            dismiss()
                            scope.launch { load(chapter.part.toInt(), 0.0) }
                        })
                    }
                }
                Text(
                    volume?.title.orEmpty(),
                    Modifier.weight(1f),
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                IconButton({ settings.fontSize -= Settings.STEP }, enabled = !quiet) {
                    Icon(Icons.Outlined.TextDecrease, "글자 줄이기")
                }
                IconButton({ settings.fontSize += Settings.STEP }, enabled = !quiet) {
                    Icon(Icons.Outlined.TextIncrease, "글자 키우기")
                }
                IconButton({
                    saved = !saved
                    model.engine.setSaved(book, saved)
                    model.changed()
                }, enabled = !quiet && volume != null) {
                    Icon(
                        if (saved) Icons.Outlined.Bookmark else Icons.Outlined.BookmarkBorder,
                        if (saved) "저장 취소" else "나중에 읽기",
                    )
                }
                Menu({ Icon(Icons.Outlined.MoreVert, "더 보기") }, !quiet) { dismiss ->
                    if (wide) {
                        DropdownMenuItem({ Text(if (settings.spread) "한 쪽 보기" else "두 쪽 보기") }, {
                            dismiss()
                            settings.spread = !settings.spread
                        })
                    }
                    DropdownMenuItem({ Text("공유") }, {
                        dismiss()
                        context.share(model.engine.bookLink(book))
                    })
                    if (volume?.canReport == true) {
                        DropdownMenuItem({ Text("신고") }, {
                            dismiss()
                            reports = true
                        })
                    }
                }
            }
            Box(
                Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .pointerInput(Unit) {
                        detectTapGestures { point ->
                            when {
                                point.x < size.width * .25f -> turnPage(-1)
                                point.x > size.width * .75f -> turnPage(1)
                                else -> quiet = !quiet
                            }
                        }
                    }
                    .pointerInput(Unit) {
                        var distance = 0f
                        detectHorizontalDragGestures(
                            onDragStart = { distance = 0f },
                            onDragEnd = {
                                if (abs(distance) > 50.dp.toPx()) turnPage(if (distance < 0) 1 else -1)
                            },
                        ) { _, change -> distance += change }
                    }
                    .padding(horizontal = 26.dp, vertical = 8.dp)
                    .onSizeChanged { area = it }
                    .graphicsLayer {
                        val angle = tilt.value
                        cameraDistance = size.width * 4.3f
                        rotationX = 17f * angle
                        rotationY = -26f * angle
                        rotationZ = -4f * angle
                        scaleX = 1f - .24f * angle
                        scaleY = scaleX
                    },
            ) {
                if (shown == null) {
                    if (failure == null) CircularProgressIndicator(Modifier.align(Alignment.Center))
                } else {
                    val visible = shown.pages.subList(page.coerceAtMost(total - 1), end.coerceAtLeast(1))
                    val ink = MaterialTheme.colorScheme.onBackground
                    Canvas(
                        Modifier
                            .fillMaxSize()
                            .testTag("page")
                            .semantics { contentDescription = visible.joinToString("\n") { it.text } },
                    ) {
                        visible.forEachIndexed { column, it ->
                            val left = column * (shown.size.width + gap).toFloat()
                            translate(left, 0f) {
                                clipRect(right = shown.size.width.toFloat(), bottom = it.bottom - it.top) {
                                    translate(top = -it.top) { drawText(it.layout, ink) }
                                }
                            }
                        }
                    }
                    visible.forEachIndexed { column, it ->
                        val left = column * (shown.size.width + gap).toFloat()
                        for ((picture, place) in shown.picturesOn(it)) {
                            key(book, number, picture.number) {
                                PictureView(model, book, picture, place.translate(left, 0f))
                            }
                        }
                    }
                    PaperTurn(model, book, shown, page, columns, gap, place == null) { tilt.value = it }
                }
            }
            Column(hidden.padding(horizontal = 14.dp)) {
                LinearProgressIndicator({ progress }, Modifier.fillMaxWidth().padding(horizontal = 12.dp))
                Row(
                    Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    TextButton({ turn(-1) }, enabled = !quiet && (page > 0 || number > 0)) { Text("이전") }
                    if (shown != null) {
                        val range = if (end == page + 1) "$end" else "${page + 1}–$end"
                        Text(
                            "$range / $total · ${ceil(progress * 100).toInt()}%",
                            Modifier.testTag("status"),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    TextButton({ turn(1) }, Modifier.testTag("next"), enabled = !quiet && shown != null) {
                        val last = end == total && number + 1 == volume?.count?.toInt()
                        Text(if (last) "완독" else "다음")
                    }
                }
            }
        }
    }

    if (finished) {
        AlertDialog(
            onDismissRequest = close,
            title = { Text("다 읽었어요") },
            text = {
                next?.let {
                    Text("다음 글 《${it.title}》\n${it.author} · ${it.genre}\n\n${it.intro.take(110)}")
                }
            },
            confirmButton = {
                next?.let {
                    TextButton({
                        finished = false
                        book = it.id
                    }) { Text("다음 글 읽기") }
                }
            },
            dismissButton = { TextButton(close) { Text("목록으로") } },
        )
    }
    failure?.let {
        val dismiss = {
            failure = null
            if (part == null) close()
        }
        AlertDialog(
            onDismissRequest = dismiss,
            title = { Text("책을 열지 못했어요") },
            text = { Text(it) },
            confirmButton = { TextButton(dismiss) { Text("닫기") } },
        )
    }
    if (reports) ReportDialog(model, book) { reports = false }
}

private class Spread(val layout: Pages, val first: Int)

/** Keep navigation live. Only the departing sheet is drawn over the new pages. */
@Composable
private fun PaperTurn(
    model: Model, book: String, shown: Pages, page: Int, columns: Int, gap: Int, openCover: Boolean,
    onTilt: (Float) -> Unit,
) {
    val incoming = remember(book, shown, page) { Spread(shown, page) }
    var last by remember(book) { mutableStateOf<Spread?>(null) }
    var departing by remember(book) { mutableStateOf<Spread?>(null) }
    var opening by remember(book) { mutableStateOf<Book?>(null) }
    var forward by remember(book) { mutableStateOf(true) }
    val progress = remember(book) { Animatable(0f) }
    LaunchedEffect(incoming) {
        val old = last
        last = incoming
        departing = null
        opening = null
        if (old != null && old.layout.size != shown.size) return@LaunchedEffect
        progress.snapTo(0f)
        if (old == null) {
            if (!openCover) return@LaunchedEffect
            opening = model.engine.book(book) ?: return@LaunchedEffect
        } else {
            forward = if (old.layout === shown) page > old.first else page == 0
            departing = old
        }
        // Compose automatically respects the system animator duration scale.
        val easing = CubicBezierEasing(.4f, 0f, .4f, 1f)
        if (old == null) {
            onTilt(1f)
            try {
                progress.animateTo(1f, tween(700, easing = easing)) {
                    onTilt(((1f - value) * 1.4f).coerceAtMost(1f))
                }
            } finally {
                onTilt(0f)
            }
        } else {
            progress.animateTo(1f, tween(480, easing = easing))
        }
        departing = null
        opening = null
    }
    val cover = opening
    val old = departing
    if (old == null && cover == null) return
    val right = columns == 2 && forward
    val paper = MaterialTheme.colorScheme.background
    val ink = MaterialTheme.colorScheme.onBackground
    val size = with(LocalDensity.current) { DpSize(shown.size.width.toDp(), shown.size.height.toDp()) }
    Box(
        Modifier.size(size).clearAndSetSemantics { }.graphicsLayer {
            transformOrigin = TransformOrigin(if (forward) 0f else 1f, .5f)
            translationX = if (right) (shown.size.width + gap).toFloat() else 0f
            rotationY = (if (forward) -90f else 90f) * progress.value
            cameraDistance = this.size.width * 4.3f
            shadowElevation = 12.dp.toPx() * progress.value
        },
        contentAlignment = Alignment.Center,
    ) {
        if (cover != null) {
            Cover(model, cover)
        } else if (old != null) {
            val leaf = old.layout.pages.getOrNull(old.first + if (right) 1 else 0)
            Canvas(Modifier.fillMaxSize().background(paper)) {
                if (leaf != null) clipRect(bottom = leaf.bottom - leaf.top) {
                    translate(top = -leaf.top) { drawText(leaf.layout, ink) }
                }
            }
            if (leaf != null) Box(Modifier.fillMaxSize()) {
                for ((picture, place) in old.layout.picturesOn(leaf)) {
                    PictureView(model, book, picture, place)
                }
            }
        }
    }
}

/** A picture in the text. Its place is kept until it arrives. */
@Composable
private fun PictureView(model: Model, book: String, picture: Paragraph.Picture, place: Rect) {
    val image by produceState<ImageBitmap?>(null, book, picture.number) {
        value = withContext(Dispatchers.IO) {
            runCatching { model.engine.picture(book, picture.number) }.getOrNull()
                ?.let { BitmapFactory.decodeByteArray(it, 0, it.size)?.asImageBitmap() }
        }
    }
    val size = with(LocalDensity.current) { DpSize(place.width.toDp(), place.height.toDp()) }
    Box(
        Modifier
            .offset { place.topLeft.round() }
            .size(size)
            .clip(RoundedCornerShape(4.dp))
            .background(MaterialTheme.colorScheme.surfaceVariant),
    ) {
        image?.let {
            Image(
                it, picture.description.ifEmpty { "그림" },
                Modifier.fillMaxSize().testTag("picture-${picture.number}"),
                contentScale = ContentScale.FillBounds,
            )
        }
    }
}

@Composable
private fun Menu(
    icon: @Composable () -> Unit,
    enabled: Boolean,
    items: @Composable (dismiss: () -> Unit) -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    Box {
        IconButton({ open = true }, enabled = enabled, content = icon)
        DropdownMenu(open, { open = false }) { items { open = false } }
    }
}

@Composable
private fun ReportDialog(model: Model, book: String, close: () -> Unit) {
    val scope = rememberCoroutineScope()
    val signedIn = model.account.name != null
    var reason by rememberSaveable { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf<String?>(null) }
    AlertDialog(
        onDismissRequest = close,
        title = { Text("신고") },
        text = {
            Column(
                Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                if (signedIn) {
                    Text("저작권 침해나 유해한 내용을 알려 주세요. 개인정보는 적지 마세요. 처리 결과는 계정 화면에 표시돼요.")
                    OutlinedTextField(
                        reason, { reason = it.limit(500) }, Modifier.heightIn(min = 120.dp),
                        label = { Text("신고 사유 · 500자 이내") },
                    )
                    failure?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                } else {
                    Text("신고하려면 목록 화면에서 먼저 로그인해 주세요.")
                }
                val browser = LocalUriHandler.current
                TextButton({ browser.openUri(model.engine.copyrightLink()) }) { Text("신고 처리 절차 보기") }
            }
        },
        confirmButton = {
            if (signedIn) {
                TextButton({
                    busy = true
                    scope.launch {
                        failure = attempt { model.engine.report(book, reason) }
                        busy = false
                        if (failure == null) close()
                    }
                }, enabled = !busy && reason.isNotBlank()) { Text("신고 제출") }
            }
        },
        dismissButton = { TextButton(close) { Text("닫기") } },
    )
}
