package one.openbase.mail.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import one.openbase.mail.AppModel
import one.openbase.mail.Host
import one.openbase.mail.Notice
import one.openbase.mail.R
import uniffi.openmail_engine.Phase

@Composable
fun Root(model: AppModel) {
    val context = LocalContext.current
    val configuration = LocalConfiguration.current
    val language = model.account.language
    val localized = remember(context, configuration, language) { Host.localized(context, language) }
    CompositionLocalProvider(
        LocalContext provides localized,
        LocalConfiguration provides localized.resources.configuration,
        LocalResources provides localized.resources,
    ) {
        MailContent(model)
    }
}

@Composable
private fun MailContent(model: AppModel) {
    OpenMailTheme {
        Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
            Box(Modifier.fillMaxSize()) {
                when (model.account.phase) {
                    Phase.STARTING -> Unit
                    Phase.SIGNED_OUT, Phase.SIGNING_IN -> SignIn(model)
                    Phase.READY -> Main(model)
                }
                val notice = model.notice
                AnimatedVisibility(
                    notice != null,
                    modifier = Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(bottom = 88.dp),
                    enter = slideInVertically { it } + fadeIn(),
                    exit = slideOutVertically { it } + fadeOut(),
                ) {
                    if (notice != null) Toast(model, notice)
                }
            }
            if (model.account.phase == Phase.READY) {
                // A new composer for each draft, so one never keeps what another held.
                model.composing?.let { draft -> key(draft) { Composer(model, draft) } }
                if (model.settingsOpen) SettingsScreen(model)
                if (model.drive != null) DrivePicker(model)
                val pending = model.pendingDeletion
                if (pending.isNotEmpty()) {
                    val close = { model.pendingDeletion = emptyList() }
                    AlertDialog(
                        onDismissRequest = close,
                        title = { Text(stringResource(R.string.delete_forever)) },
                        text = {
                            Column {
                                Text(pluralStringResource(R.plurals.selected, pending.size, pending.size))
                                Text(stringResource(R.string.irreversible))
                            }
                        },
                        confirmButton = {
                            TextButton(onClick = { close(); model.engine.trash(pending) }) {
                                Text(stringResource(R.string.delete_forever), color = MaterialTheme.colorScheme.error)
                            }
                        },
                        dismissButton = { TextButton(onClick = close) { Text(stringResource(R.string.cancel)) } },
                    )
                }
            }
        }
    }
}

/** The notice of the last change, with Undo while a sent mail can be taken back. */
@Composable
private fun Toast(model: AppModel, notice: Notice) {
    Surface(shape = RoundedCornerShape(50), tonalElevation = 6.dp, shadowElevation = 8.dp, modifier = Modifier.padding(horizontal = 24.dp)) {
        Row(Modifier.padding(start = 16.dp, end = if (notice.unsend != null || notice.undoMove != null) 4.dp else 16.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(notice.text, style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.Center, modifier = Modifier.padding(vertical = 10.dp))
            notice.undoMove?.let { key ->
                TextButton(onClick = { model.undoMove(key) }) { Text(stringResource(R.string.undo), fontWeight = FontWeight.SemiBold) }
            }
            notice.unsend?.let { key ->
                TextButton(onClick = { model.unsend(key) }) { Text(stringResource(R.string.undo), fontWeight = FontWeight.SemiBold) }
            }
        }
    }
}

@Composable
private fun SignIn(model: AppModel) {
    Column(
        Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding().padding(horizontal = 28.dp, vertical = 24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Spacer(Modifier.weight(1f))
        Image(
            painterResource(R.drawable.logo),
            contentDescription = null,
            modifier = Modifier.size(96.dp).shadow(12.dp, RoundedCornerShape(22.dp)).clip(RoundedCornerShape(22.dp)),
        )
        Spacer(Modifier.height(18.dp))
        Text(stringResource(R.string.welcome), style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center)
        Spacer(Modifier.height(10.dp))
        Text(stringResource(R.string.welcome_detail), color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
        model.account.problem?.let {
            Spacer(Modifier.height(10.dp))
            Text(it, color = MaterialTheme.colorScheme.error, textAlign = TextAlign.Center)
        }
        Spacer(Modifier.weight(1f))
        Box(Modifier.widthIn(max = 480.dp).fillMaxWidth().height(52.dp), contentAlignment = Alignment.Center) {
            if (model.account.phase == Phase.SIGNING_IN) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
                    Text(stringResource(R.string.signing_in), color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            } else {
                Button(onClick = { model.signIn() }, shape = RoundedCornerShape(14.dp), modifier = Modifier.fillMaxSize()) {
                    Text(stringResource(R.string.sign_in), style = MaterialTheme.typography.titleMedium)
                }
            }
        }
    }
}
