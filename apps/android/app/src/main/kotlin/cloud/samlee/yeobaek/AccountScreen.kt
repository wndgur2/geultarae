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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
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
fun AccountScreen(
    model: Model,
    showAuthor: (String) -> Unit,
    showAdmin: () -> Unit,
    close: () -> Unit,
) {
    var mode by rememberSaveable { mutableStateOf(Mode.LOG_IN) }
    var recovery by rememberSaveable { mutableStateOf<String?>(null) }
    val code = recovery
    val name = model.account.name
    // The code is shown only once, so leaving needs its own button.
    val back = { if (code == null) close() }
    BackHandler(onBack = back)
    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Text(
                        when {
                            code != null -> "복구 코드를 보관하세요"
                            else -> name ?: mode.title
                        },
                        fontWeight = FontWeight.Bold,
                    )
                },
                navigationIcon = {
                    if (code == null) {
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
                code != null -> SaveCode(code, close)
                name != null -> SignedIn(model, name, showAuthor, showAdmin, close)
                else -> SignedOut(model, mode, { mode = it }, { recovery = it }, close)
            }
            LegalLinks(model)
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
    var isOldEnough by rememberSaveable { mutableStateOf(false) }
    var agreed by rememberSaveable { mutableStateOf(false) }
    val consents = isOldEnough && agreed
    var tried by rememberSaveable { mutableStateOf(false) }
    var taken by rememberSaveable { mutableStateOf<String?>(null) }
    val wrongName = tried && model.engine.wrongName(name)
    val isTaken = mode == Mode.SIGN_UP && taken == name
    val nameRule = when {
        wrongName -> " · 영문, 숫자, 밑줄 3~32자"
        isTaken -> " · 이미 사용 중이에요"
        else -> ""
    }
    val wrongPassword = tried && model.engine.wrongPassword(password)

    Text("다른 기기에서도 읽던 곳부터 이어 읽을 수 있어요.")
    OutlinedTextField(
        name, { name = it },
        Modifier.fillMaxWidth().testTag("name").semantics { contentType = ContentType.Username },
        // A rule in the label takes no extra line, so nothing moves.
        label = { Text("아이디" + nameRule) },
        isError = wrongName || isTaken,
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
    val label = if (mode == Mode.RECOVER) "새 비밀번호" else "비밀번호"
    Password(password, label + if (wrongPassword) " · 6자 이상" else "", new, wrongPassword) {
        password = it
    }
    if (mode == Mode.SIGN_UP) {
        Column(Modifier.padding(top = 6.dp)) {
            Consent("만 14세 이상이에요.", isOldEnough) { isOldEnough = it }
            Consent("이용약관에 동의해요.", agreed) { agreed = it }
            Text(
                "가입하면 계정과 독서 기록을 일본에 있는 서버에 저장해요. 아래 개인정보 처리방침에서 자세히 볼 수 있어요.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
    val ready = name.isNotBlank() && password.isNotEmpty() && (mode != Mode.SIGN_UP || consents)
    Submit(mode.title, ready) {
        tried = true
        if (model.engine.wrongName(name) || model.engine.wrongPassword(password)) return@Submit null
        var recovery: String? = null
        // The field can change before the answer comes.
        val sent = name
        val failure = attempt {
            when (mode) {
                Mode.LOG_IN -> model.engine.logIn(name, password)
                Mode.SIGN_UP -> recovery = model.engine.signUp(sent, password, consents)
                Mode.RECOVER -> recovery = model.engine.recover(name, code, password)
            }
        }
        if (failure != null && model.engine.nameTaken(failure)) {
            taken = sent
            return@Submit null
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
fun Consent(text: String, given: Boolean, change: (Boolean) -> Unit) {
    Row(
        Modifier.testTag(text).toggleable(given, role = Role.Checkbox, onValueChange = change),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Checkbox(given, null, Modifier.padding(12.dp))
        Text(text)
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
private fun SignedIn(
    model: Model,
    name: String,
    showAuthor: (String) -> Unit,
    showAdmin: () -> Unit,
    close: () -> Unit,
) {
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
    Desk(model, showAuthor, showAdmin)
    Submit("로그아웃", tag = "log-out") { leave { model.engine.logOut() } }
    if (deletes) {
        Text("$name 계정과 모든 출판물, 저장한 글 목록, 활동 기록을 삭제합니다. 되돌릴 수 없어요.")
        Password(password, "비밀번호", false, false) { password = it }
        Submit("영구 삭제", password.isNotEmpty(), MaterialTheme.colorScheme.error) {
            leave { model.engine.deleteAccount(password) }
        }
    } else {
        TextButton({ deletes = true }) { Text("회원 탈퇴", color = MaterialTheme.colorScheme.error) }
    }
}

@Composable
private fun Password(
    value: String,
    label: String,
    new: Boolean,
    wrong: Boolean,
    change: (String) -> Unit,
) {
    OutlinedTextField(
        value, change,
        Modifier.fillMaxWidth().testTag("password").semantics {
            contentType = if (new) ContentType.NewPassword else ContentType.Password
        },
        label = { Text(label) },
        isError = wrong,
        singleLine = true,
        visualTransformation = PasswordVisualTransformation(),
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
    )
}

/** Runs a request once at a time and shows why it failed. */
@Composable
fun Submit(
    title: String,
    enabled: Boolean = true,
    color: Color = MaterialTheme.colorScheme.primary,
    tag: String = "submit",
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
        Modifier.testTag(tag),
        enabled = enabled && !busy,
        colors = ButtonDefaults.buttonColors(containerColor = color),
    ) { Text(title) }
}

/** The same documents as on the web, so that they can't differ. */
@Composable
fun LegalLinks(model: Model) {
    val browser = LocalUriHandler.current
    Column {
        TextButton({ browser.openUri(model.engine.termsLink()) }) { Text("이용약관") }
        TextButton({ browser.openUri(model.engine.privacyLink()) }) { Text("개인정보 처리방침") }
        TextButton({ browser.openUri(model.engine.copyrightLink()) }) { Text("권리 침해 신고") }
    }
}
