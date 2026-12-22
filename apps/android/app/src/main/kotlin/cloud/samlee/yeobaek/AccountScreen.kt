package cloud.samlee.yeobaek

import android.view.WindowManager
import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentType
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch

private enum class Mode(val title: String) {
    LOG_IN("로그인"),
    SIGN_UP("회원가입"),
    RECOVER("비밀번호 재설정"),
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AccountScreen(model: Model, close: () -> Unit) {
    var mode by rememberSaveable { mutableStateOf(Mode.LOG_IN) }
    var recovery by rememberSaveable { mutableStateOf<String?>(null) }
    var policy by rememberSaveable { mutableStateOf(false) }
    val code = recovery
    val name = model.account.name
    // The code is shown only once, so leaving needs its own button.
    val back = {
        if (policy) policy = false else if (code == null) close()
    }
    BackHandler(onBack = back)
    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Text(
                        when {
                            policy -> "이용 안내 및 개인정보"
                            code != null -> "복구 코드를 보관하세요"
                            else -> name ?: mode.title
                        },
                        fontWeight = FontWeight.Bold,
                    )
                },
                navigationIcon = {
                    if (policy || code == null) {
                        IconButton(back) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, "뒤로") }
                    }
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
            when {
                policy -> Policy(model)
                code != null -> SaveCode(code, close)
                name != null -> SignedIn(model, name, close)
                else -> SignedOut(model, mode, { mode = it }, { recovery = it }, close)
            }
            if (!policy) TextButton({ policy = true }) { Text("이용 안내 및 개인정보") }
        }
    }
}

@Composable
private fun SignedOut(
    model: Model,
    mode: Mode,
    choose: (Mode) -> Unit,
    showCode: (String) -> Unit,
    close: () -> Unit,
) {
    var name by rememberSaveable { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var code by rememberSaveable { mutableStateOf("") }
    var agreed by rememberSaveable { mutableStateOf(false) }

    Text("다른 기기에서도 읽던 곳부터 이어 읽을 수 있어요.")
    OutlinedTextField(
        name, { name = it },
        Modifier.fillMaxWidth().testTag("name").semantics { contentType = ContentType.Username },
        label = { Text("아이디 · 영문, 숫자, 밑줄 3~32자") },
        singleLine = true,
        keyboardOptions = KeyboardOptions(KeyboardCapitalization.None, false, KeyboardType.Ascii),
    )
    if (mode == Mode.RECOVER) {
        OutlinedTextField(
            code, { code = it }, Modifier.fillMaxWidth(),
            label = { Text("복구 코드") }, singleLine = true,
        )
    }
    val new = mode != Mode.LOG_IN
    Password(password, if (new) "새 비밀번호 · 12자 이상" else "비밀번호", new) { password = it }
    if (mode == Mode.SIGN_UP) {
        Row(
            Modifier.toggleable(agreed, role = Role.Checkbox) { agreed = it },
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Checkbox(agreed, null, Modifier.padding(12.dp))
            Text("이용 안내와 개인정보 처리 내용을 확인했어요.")
        }
    }
    val ready = name.isNotBlank() && password.isNotEmpty() && (mode != Mode.SIGN_UP || agreed)
    Submit(mode.title, ready) {
        var recovery: String? = null
        val failure = attempt {
            when (mode) {
                Mode.LOG_IN -> model.engine.logIn(name, password)
                Mode.SIGN_UP -> recovery = model.engine.signUp(name, password)
                Mode.RECOVER -> recovery = model.engine.recover(name, code, password)
            }
        }
        if (failure == null) {
            recovery?.let(showCode)
            model.refresh()
            if (recovery == null) close()
        }
        failure
    }
    Row {
        for (other in Mode.entries - mode) TextButton({ choose(other) }) { Text(other.title) }
    }
}

@Composable
private fun SaveCode(code: String, close: () -> Unit) {
    val context = LocalContext.current
    val window = LocalActivity.current?.window
    DisposableEffect(window) {
        window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        onDispose { window?.clearFlags(WindowManager.LayoutParams.FLAG_SECURE) }
    }
    Text("비밀번호를 잊었을 때 필요한 일회용 코드입니다. 이 창을 닫으면 다시 표시되지 않아요.")
    SelectionContainer { Text(code, fontFamily = FontFamily.Monospace) }
    TextButton({ context.share(code) }) { Text("코드 보관하기") }
    Button(close) { Text("보관했어요") }
}

@Composable
private fun SignedIn(model: Model, name: String, close: () -> Unit) {
    var deletes by rememberSaveable { mutableStateOf(false) }
    var password by remember { mutableStateOf("") }
    suspend fun leave(call: () -> Unit): String? {
        val failure = attempt(call)
        if (failure == null) {
            model.changed()
            close()
        }
        return failure
    }
    Text("원고 올리기와 출판물 관리는 아직 웹에서 할 수 있어요.")
    Submit("로그아웃") { leave { model.engine.logOut() } }
    if (deletes) {
        Text("$name 계정과 모든 출판물, 저장한 글 목록, 활동 기록을 삭제합니다. 되돌릴 수 없어요.")
        Password(password, "비밀번호", false) { password = it }
        Submit("영구 삭제", password.isNotEmpty(), MaterialTheme.colorScheme.error) {
            leave { model.engine.deleteAccount(password) }
        }
    } else {
        TextButton({ deletes = true }) { Text("회원 탈퇴", color = MaterialTheme.colorScheme.error) }
    }
}

@Composable
private fun Password(value: String, label: String, new: Boolean, change: (String) -> Unit) {
    OutlinedTextField(
        value, change,
        Modifier.fillMaxWidth().testTag("password").semantics {
            contentType = if (new) ContentType.NewPassword else ContentType.Password
        },
        label = { Text(label) },
        singleLine = true,
        visualTransformation = PasswordVisualTransformation(),
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
    )
}

/** Runs a request once at a time and shows why it failed. */
@Composable
private fun Submit(
    title: String,
    enabled: Boolean = true,
    color: androidx.compose.ui.graphics.Color = MaterialTheme.colorScheme.primary,
    action: suspend () -> String?,
) {
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf<String?>(null) }
    failure?.let { Text(it, color = MaterialTheme.colorScheme.error) }
    Button(
        {
            busy = true
            scope.launch {
                failure = action()
                busy = false
            }
        },
        Modifier.testTag("submit"),
        enabled = enabled && !busy,
        colors = ButtonDefaults.buttonColors(containerColor = color),
    ) { Text(title) }
}

@Composable
private fun Policy(model: Model) {
    val contact = model.account.contact
    if (contact.isNotEmpty()) Text("운영 및 권리 침해 문의 · $contact")
    Text("무료로 읽기", fontWeight = FontWeight.Bold)
    Text(
        "저작권은 창작자에게 있습니다. 기본 수록작 9편은 글타래를 위해 만든 AI 창작물이며 작가명은 가상 필명입니다. " +
            "권리 침해나 유해 콘텐츠는 독서 화면에서 신고하세요. 검토 후 공개가 중지될 수 있습니다.",
    )
    Text("저장하는 정보", fontWeight = FontWeight.Bold)
    Text(
        "로그인 없이 읽으면 저장함, 구독, 열람과 완독 기록은 이 기기에만 저장됩니다. 가입하면 아이디, 비밀번호와 " +
            "복구 코드의 해시, 저장함, 구독, 열람과 완독 기록, 출판물과 신고 내용을 서버에 보관합니다. 추천에는 이 기기 " +
            "또는 로그인한 계정의 독서 기록, 저장함과 구독 정보를 사용합니다. 로그인은 30일간 유지됩니다. 최근 4주 동안의 " +
            "주별 활동 여부로 재방문을 집계합니다.",
    )
    Text(
        "열어 본 책은 인터넷 없이 읽을 수 있도록 이 기기에 보관합니다. 탈퇴하면 계정과 관련 데이터를 운영 저장소에서 " +
            "삭제합니다. 운영 백업은 7일이 지난 후 다음 정기 백업 때 정리합니다.",
    )
}
