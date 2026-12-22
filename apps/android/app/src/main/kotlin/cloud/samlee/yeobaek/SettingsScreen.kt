package cloud.samlee.yeobaek

import android.content.Intent
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.TextDecrease
import androidx.compose.material.icons.outlined.TextIncrease
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SettingsScreen(model: Model, close: () -> Unit) {
    val context = LocalContext.current
    val settings = context.settings
    var policy by rememberSaveable { mutableStateOf(false) }
    val back = { if (policy) policy = false else close() }
    BackHandler(policy, back)
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(if (policy) "이용 안내 및 개인정보" else "설정", fontWeight = FontWeight.Bold) },
                navigationIcon = {
                    IconButton(back) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, "뒤로") }
                },
            )
        },
    ) { insets ->
        Column(
            Modifier
                .padding(insets)
                .verticalScroll(rememberScrollState())
                .padding(20.dp)
                .widthIn(max = 480.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            if (policy) {
                Policy(model)
                return@Column
            }
            Heading("화면")
            SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
                Theme.entries.forEachIndexed { n, theme ->
                    SegmentedButton(
                        selected = settings.theme == theme,
                        onClick = { settings.theme = theme },
                        shape = SegmentedButtonDefaults.itemShape(n, Theme.entries.size),
                        modifier = Modifier.testTag("theme-${theme.name}"),
                    ) { Text(theme.title) }
                }
            }
            Heading("읽기")
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("글자 크기", Modifier.weight(1f))
                IconButton(
                    { settings.fontSize -= Settings.STEP },
                    enabled = settings.fontSize > Settings.SIZES.start,
                ) { Icon(Icons.Outlined.TextDecrease, "글자 줄이기") }
                Text("${settings.fontSize.toInt()}", Modifier.testTag("fontSize"))
                IconButton(
                    { settings.fontSize += Settings.STEP },
                    enabled = settings.fontSize < Settings.SIZES.endInclusive,
                ) { Icon(Icons.Outlined.TextIncrease, "글자 키우기") }
            }
            Text(
                "소리가 사라진 숲에서도 이야기는 계속된다.",
                Modifier.heightIn(min = 100.dp),
                fontFamily = FontFamily.Serif,
                fontSize = settings.fontSize.sp,
                lineHeight = 1.9.em,
            )
            Heading("정보")
            TextButton({ policy = true }) { Text("이용 안내 및 개인정보") }
            TextButton({
                context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(model.engine.siteLink())))
            }) { Text("웹에서 글타래 열기") }
            val version = remember {
                context.packageManager.getPackageInfo(context.packageName, 0).versionName
            }
            Text(
                "버전 $version",
                Modifier.padding(horizontal = 12.dp),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@Composable
private fun Heading(text: String) {
    Text(text, Modifier.padding(top = 8.dp), fontWeight = FontWeight.Bold)
}
