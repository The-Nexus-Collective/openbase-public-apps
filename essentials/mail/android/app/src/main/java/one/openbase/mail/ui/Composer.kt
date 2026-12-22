package one.openbase.mail.ui

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.InsertDriveFile
import androidx.compose.material.icons.outlined.AttachFile
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.ExpandLess
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import kotlinx.coroutines.launch
import one.openbase.mail.AppModel
import one.openbase.mail.ComposerState
import one.openbase.mail.R
import uniffi.openmail_engine.ComposeDraft
import uniffi.openmail_engine.ComposeMode

private enum class Field { TO, CC, BCC, SUBJECT, BODY }

/** The composer over the whole screen; what it holds and does is `ComposerState`. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun Composer(model: AppModel, draft: ComposeDraft) {
    val state = remember(draft) { ComposerState(draft, model) }
    val senders = remember(draft, model.mailboxes) { model.senders }
    // A mailto link can open the composer before the mailboxes are there.
    val early = remember(draft) { senders.isEmpty() }
    var focus by remember { mutableStateOf<Field?>(null) }
    var closing by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val files = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        if (uris.isNotEmpty()) scope.launch { state.attach(uris) }
    }
    val photos = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia()) { uris ->
        if (uris.isNotEmpty()) scope.launch { state.attach(uris) }
    }
    val first = remember { FocusRequester() }
    val dismiss = { model.composing = null }
    val cancel: () -> Unit = { if (!state.importing) { if (state.touched) closing = true else dismiss() } }

    Dialog(
        onDismissRequest = cancel,
        properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false, dismissOnClickOutside = false),
    ) {
        Scaffold(
            topBar = {
                TopAppBar(
                    navigationIcon = { IconButton(onClick = cancel) { Icon(Icons.Outlined.Close, stringResource(R.string.cancel)) } },
                    title = { Text(stringResource(state.title)) },
                    actions = {
                        IconButton(onClick = { files.launch(arrayOf("*/*")) }, enabled = !state.importing && state.sender != null) { Icon(Icons.Outlined.AttachFile, stringResource(R.string.attach_file)) }
                        IconButton(onClick = { photos.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo)) }, enabled = !state.importing && state.sender != null) {
                            Icon(Icons.Outlined.Image, stringResource(R.string.attach_photo))
                        }
                        TextButton(onClick = { state.send(); dismiss() }, enabled = state.canSend) { Text(stringResource(R.string.send)) }
                    },
                )
            },
        ) { padding ->
            Column(Modifier.padding(padding).imePadding().fillMaxSize().verticalScroll(rememberScrollState())) {
                if (senders.size > 1 || state.sender == null) {
                    SenderPicker(state, senders)
                } else {
                    state.sender?.let { Line(stringResource(R.string.from)) { Text(it.address, style = MaterialTheme.typography.bodyLarge) } }
                }
                state.sendError?.let {
                    Text(it, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(16.dp))
                }
                HorizontalDivider()
                Address(state, stringResource(R.string.to), state.to, Modifier.then(if (draft.to.isEmpty()) Modifier.focusRequester(first) else Modifier).onFocusChanged { if (it.isFocused) focus = Field.TO }) {
                    state.to = it; state.suggest(it); state.changed()
                }
                Suggestions(model, state, focus == Field.TO) { state.to = state.picking(it, state.to); state.suggest(""); state.changed() }
                HorizontalDivider()
                if (state.showCopies || state.cc.isNotEmpty() || state.bcc.isNotEmpty()) {
                    Address(state, stringResource(R.string.cc), state.cc, Modifier.onFocusChanged { if (it.isFocused) focus = Field.CC }) {
                        state.cc = it; state.suggest(it); state.changed()
                    }
                    Suggestions(model, state, focus == Field.CC) { state.cc = state.picking(it, state.cc); state.suggest(""); state.changed() }
                    HorizontalDivider()
                    Address(state, stringResource(R.string.bcc), state.bcc, Modifier.onFocusChanged { if (it.isFocused) focus = Field.BCC }) {
                        state.bcc = it; state.suggest(it); state.changed()
                    }
                    Suggestions(model, state, focus == Field.BCC) { state.bcc = state.picking(it, state.bcc); state.suggest(""); state.changed() }
                } else {
                    TextButton(onClick = { state.showCopies = true }, modifier = Modifier.padding(horizontal = 4.dp)) {
                        Text(stringResource(R.string.cc_bcc), color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
                HorizontalDivider()
                Plain(
                    state.subject,
                    { state.subject = it; state.changed() },
                    stringResource(R.string.subject),
                    Modifier.fillMaxWidth().onFocusChanged { if (it.isFocused) focus = Field.SUBJECT },
                    KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                )
                HorizontalDivider()
                TextField(
                    state.text,
                    { state.text = it; state.changed() },
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 220.dp)
                        .then(if (draft.to.isEmpty()) Modifier else Modifier.focusRequester(first))
                        .onFocusChanged { if (it.isFocused) focus = Field.BODY },
                    colors = clear(),
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                )
                Quoted(model, state)
                if (draft.hasOriginalAttachments && draft.mode == ComposeMode.FORWARD) {
                    ListItem(
                        headlineContent = { Text(stringResource(R.string.include_the_original_attachments)) },
                        trailingContent = { Switch(state.forwardAttachments, { state.forwardAttachments = it; state.changed() }) },
                    )
                }
                for (file in state.files) {
                    ListItem(
                        leadingContent = { Icon(Icons.AutoMirrored.Outlined.InsertDriveFile, null) },
                        headlineContent = { Text(file.name) },
                        trailingContent = { IconButton(onClick = { state.remove(file) }) { Icon(Icons.Outlined.Close, stringResource(R.string.remove_file)) } },
                    )
                }
            }
        }
        LaunchedEffect(senders) { if (early) senders.firstOrNull()?.let(state::adopt) }
        LaunchedEffect(focus, state.sender) { state.suggest("") }
        LaunchedEffect(state.sender != null) { if (state.sender != null) first.requestFocus() }
        if (closing) {
            AlertDialog(
                onDismissRequest = { closing = false },
                title = { Text(stringResource(R.string.keep_draft_question)) },
                // A draft lies in its sender's mailbox: without one there is nowhere to save it.
                text = if (state.sender == null) ({ Text(stringResource(R.string.choose_sender_to_save)) }) else null,
                confirmButton = {
                    if (state.sender != null) TextButton(onClick = { state.close(true); dismiss() }) { Text(stringResource(R.string.save_draft)) }
                },
                dismissButton = {
                    Row {
                        TextButton(onClick = { closing = false }) { Text(stringResource(R.string.keep_writing)) }
                        TextButton(onClick = { state.close(false); dismiss() }) { Text(stringResource(R.string.delete_draft), color = MaterialTheme.colorScheme.error) }
                    }
                },
            )
        }
    }
}

@Composable
private fun SenderPicker(state: ComposerState, senders: List<uniffi.openmail_engine.SenderView>) {
    var open by remember { mutableStateOf(false) }
    Box {
        Line(stringResource(R.string.from), Modifier.clickable { open = true }) {
            Text(state.sender?.label ?: stringResource(R.string.choose_sender), style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
            Icon(if (open) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            for (sender in senders) {
                DropdownMenuItem(
                    text = {
                        Text(sender.label)
                    },
                    onClick = { open = false; state.choose(sender) },
                )
            }
        }
    }
}

@Composable
private fun Line(label: String, modifier: Modifier = Modifier, content: @Composable androidx.compose.foundation.layout.RowScope.() -> Unit) {
    Row(modifier.fillMaxWidth().heightIn(min = 52.dp).padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(label, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.widthIn(min = 40.dp))
        content()
    }
}

@Composable
private fun Address(state: ComposerState, label: String, value: String, modifier: Modifier, onChange: (String) -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(label, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(start = 16.dp).widthIn(min = 40.dp))
        Plain(value, onChange, null, modifier.weight(1f), KeyboardOptions(keyboardType = KeyboardType.Email, autoCorrectEnabled = false))
    }
    state.invalid(value)?.let { address ->
        Text(stringResource(R.string.bad_address, address), color = MaterialTheme.colorScheme.error,
            style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp))
    }
}

@Composable
private fun Plain(value: String, onChange: (String) -> Unit, placeholder: String?, modifier: Modifier, keyboard: KeyboardOptions) {
    TextField(
        value,
        onChange,
        modifier = modifier,
        placeholder = placeholder?.let { { Text(it) } },
        singleLine = true,
        colors = clear(),
        keyboardOptions = keyboard,
        textStyle = TextStyle.Default.merge(MaterialTheme.typography.bodyLarge),
    )
}

@Composable
private fun clear() = TextFieldDefaults.colors(
    focusedContainerColor = Color.Transparent,
    unfocusedContainerColor = Color.Transparent,
    focusedIndicatorColor = Color.Transparent,
    unfocusedIndicatorColor = Color.Transparent,
)

@Composable
private fun Suggestions(model: AppModel, state: ComposerState, shown: Boolean, onPick: (uniffi.openmail_engine.SuggestionView) -> Unit) {
    if (!shown || model.suggestions.isEmpty() || state.sender == null) return
    Column(Modifier.padding(start = 56.dp)) {
        for (suggestion in model.suggestions) {
            ListItem(
                headlineContent = { Text(suggestion.name.ifEmpty { suggestion.address }) },
                supportingContent = if (suggestion.name.isEmpty()) null else ({ Text(suggestion.address) }),
                modifier = Modifier.clickable { onPick(suggestion) },
            )
        }
    }
}

/** The server quotes the original below what is written; this shows what goes along. */
@Composable
private fun Quoted(model: AppModel, state: ComposerState) {
    val draft = state.draft
    val message = model.message
    if (draft.mode == ComposeMode.NEW || message == null || message.reference != draft.reply || message.text.isEmpty()) return
    var open by remember { mutableStateOf(false) }
    val dates = dates
    val header = if (draft.mode == ComposeMode.FORWARD) {
        stringResource(R.string.forwarded_message)
    } else {
        stringResource(R.string.quote_header, dates.dateTime(message.date), message.from.joinToString(", ") { it.label })
    }
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
        Row(Modifier.fillMaxWidth().clickable { open = !open }.padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(header, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(1f))
            Icon(if (open) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        if (open) {
            Text(message.text.trim(), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 12)
        }
    }
}
