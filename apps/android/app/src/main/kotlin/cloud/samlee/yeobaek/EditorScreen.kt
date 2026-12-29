package cloud.samlee.yeobaek

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.net.Uri
import android.provider.OpenableColumns
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.OpenDocument
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia
import androidx.compose.foundation.Image
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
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
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import cloud.samlee.yeobaek.engine.Details
import cloud.samlee.yeobaek.engine.Draft
import cloud.samlee.yeobaek.engine.OwnBook
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.IOException
import kotlin.math.max
import kotlin.math.roundToInt

/** What was filled in to publish a manuscript, or to change `book`. */
class Editor(val book: OwnBook?) {
    var draft by mutableStateOf<Draft?>(null)
    var details by mutableStateOf(book?.details ?: Details("", "", "소설", ""))
    var cover by mutableStateOf<ByteArray?>(null)
    var hasRights by mutableStateOf(false)
    var licenses by mutableStateOf(false)
    var reads by mutableStateOf(false)
    var failure by mutableStateOf<String?>(null)
    val isComplete
        get() = details.title.isNotBlank() && details.author.isNotBlank() && !reads &&
            (book != null || hasRights && licenses)
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun EditorScreen(model: Model, editor: Editor) {
    val context = LocalContext.current
    val book = editor.book
    val close = { model.editor = null }
    BackHandler(onBack = close)
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(if (book == null) "글 올리기" else "글 정보 수정", fontWeight = FontWeight.Bold) },
                navigationIcon = {
                    IconButton(close) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, "뒤로") }
                },
            )
        },
    ) { insets ->
        Column(
            Modifier
                .padding(insets)
                .imePadding()
                .verticalScroll(rememberScrollState())
                .padding(20.dp)
                .widthIn(max = 480.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            if (book == null) Manuscript(model, editor)
            if (book == null && editor.draft == null) return@Column
            Fields(model, editor)
            if (book == null) {
                Consent("이 원고와 표지를 무료로 공개할 권리가 있습니다.", editor.hasRights) {
                    editor.hasRights = it
                }
                Consent(LICENSE, editor.licenses) { editor.licenses = it }
                val browser = LocalUriHandler.current
                TextButton({ browser.openUri(model.engine.termsLink() + "#license") }) { Text("이용약관") }
            }
            Submit(if (book == null) "무료로 출판하기" else "변경 사항 저장", editor.isComplete) {
                val failure = attempt {
                    if (book != null) {
                        model.engine.editBook(book.id, editor.details, editor.cover)
                    } else {
                        model.engine.publish(
                            checkNotNull(editor.draft).id, editor.details, editor.cover,
                            editor.hasRights, editor.licenses,
                        )
                    }
                }
                if (failure == null) {
                    if (editor.cover != null) model.coverEdits++
                    model.changed()
                    close()
                    val done = if (book == null) "글을 올렸어요. 저장함에서도 볼 수 있어요." else "글 정보를 수정했어요."
                    Toast.makeText(context, done, Toast.LENGTH_LONG).show()
                }
                failure
            }
        }
    }
}

@Composable
private fun Manuscript(model: Model, editor: Editor) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val send = { read: () -> Pair<String, ByteArray> ->
        editor.reads = true
        editor.draft = null
        editor.failure = null
        scope.launch {
            editor.failure = attempt {
                val (name, data) = try {
                    read()
                } catch (_: IOException) {
                    editor.failure = "파일을 읽지 못했어요."
                    return@attempt
                }
                val draft = model.engine.importManuscript(name, data)
                editor.details = editor.details.copy(title = draft.title)
                editor.draft = draft
            } ?: editor.failure
            editor.reads = false
        }
    }
    val picker = rememberLauncherForActivityResult(OpenDocument()) { file ->
        if (file != null) send { context.fileName(file) to context.read(file) }
    }
    OutlinedButton(
        {
            val text = model.manuscriptForTests
            // Phones know Markdown under several types or none.
            if (text != null) send { "원고.md" to text.toByteArray() } else picker.launch(FORMATS)
        },
        Modifier.testTag("manuscript"),
        enabled = !editor.reads,
    ) { Text(if (editor.draft == null) "원고 고르기" else "원고 교체") }
    Text(
        if (editor.reads) "원고를 편집하는 중이에요…" else "PDF · DOCX · Markdown · TXT / 최대 25 MB",
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
    editor.failure?.let { Text(it, color = MaterialTheme.colorScheme.error) }
    editor.draft?.let { draft ->
        draft.notice?.let { Text(it, Modifier.testTag("notice")) }
        var opened by remember { mutableStateOf(false) }
        TextButton({ opened = !opened }) { Text("자동 목차와 본문 미리보기") }
        if (opened) {
            Text(draft.chapters.joinToString("\n"))
            Text(draft.preview, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun Fields(model: Model, editor: Editor) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val details = editor.details
    OutlinedTextField(
        details.title, { editor.details = editor.details.copy(title = it.limit(100)) },
        Modifier.fillMaxWidth().testTag("title"),
        label = { Text("제목") }, singleLine = true,
    )
    OutlinedTextField(
        details.author, { editor.details = editor.details.copy(author = it.limit(50)) },
        Modifier.fillMaxWidth().testTag("author"),
        label = { Text("작가명") }, singleLine = true,
    )
    Row(
        Modifier.horizontalScroll(rememberScrollState()),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        for (genre in model.engine.genres()) {
            FilterChip(
                genre == details.genre,
                { editor.details = editor.details.copy(genre = genre) },
                { Text(genre) },
            )
        }
    }
    OutlinedTextField(
        details.description, { editor.details = editor.details.copy(description = it.limit(800)) },
        Modifier.fillMaxWidth(),
        label = { Text("글 소개 · 800자 이내") }, minLines = 3, maxLines = 8,
    )

    var failure by remember { mutableStateOf<String?>(null) }
    val picker = rememberLauncherForActivityResult(PickVisualMedia()) { picture ->
        if (picture != null) {
            scope.launch {
                val cover = withContext(Dispatchers.IO) { context.cover(picture) }
                failure = if (cover == null) "표지 이미지를 확인해 주세요." else null
                if (cover != null) editor.cover = cover
            }
        }
    }
    val cover = editor.cover
    if (cover != null) {
        val picture = remember(cover) { BitmapFactory.decodeByteArray(cover, 0, cover.size).asImageBitmap() }
        Image(picture, "고른 표지", Modifier.height(145.dp))
    }
    OutlinedButton({ picker.launch(PickVisualMediaRequest(PickVisualMedia.ImageOnly)) }) {
        Text(if (cover != null || editor.book?.hasCover == true) "표지 바꾸기" else "표지 고르기")
    }
    failure?.let { Text(it, color = MaterialTheme.colorScheme.error) }
    Text(
        "600 × 870 크기에 맞게 가운데를 잘라 써요. 표지가 없으면 제목으로 만들어요.",
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
}

const val LICENSE = "글타래가 이 글을 서비스 안에서 보여 주고, 일부를 쇼츠와 추천에 발췌하고, 독자가 연결한 Claude 같은 " +
    "AI 서비스에 전달하는 데 동의합니다. 저작권은 저에게 남습니다."

private val FORMATS = arrayOf(
    "application/pdf",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "text/*",
    "application/octet-stream",
)

private fun Context.fileName(file: Uri): String =
    contentResolver.query(file, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
        if (it.moveToFirst()) it.getString(0) else null
    } ?: file.lastPathSegment.orEmpty()

/** Stops above what the server takes, so that a mistaken choice can't fill the memory. */
private fun Context.read(file: Uri): ByteArray {
    val input = contentResolver.openInputStream(file) ?: throw IOException()
    val data = ByteArrayOutputStream()
    input.use {
        val buffer = ByteArray(1 shl 16)
        while (data.size() <= 25_000_000) {
            val count = it.read(buffer)
            if (count < 0) break
            data.write(buffer, 0, count)
        }
    }
    return data.toByteArray()
}

/** A picture cut to fill a cover, as the JPEG that the server takes. */
private fun Context.cover(picture: Uri): ByteArray? = try {
    val (width, height) = 600 to 870
    val whole = ImageDecoder.decodeBitmap(ImageDecoder.createSource(contentResolver, picture)) { decoder, info, _ ->
        decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        val scale = max(width.toDouble() / info.size.width, height.toDouble() / info.size.height)
        decoder.setTargetSize(
            (info.size.width * scale).roundToInt().coerceAtLeast(width),
            (info.size.height * scale).roundToInt().coerceAtLeast(height),
        )
    }
    val cut = Bitmap.createBitmap(whole, (whole.width - width) / 2, (whole.height - height) / 2, width, height)
    ByteArrayOutputStream().also { cut.compress(Bitmap.CompressFormat.JPEG, 88, it) }.toByteArray()
} catch (_: IOException) {
    null
}
