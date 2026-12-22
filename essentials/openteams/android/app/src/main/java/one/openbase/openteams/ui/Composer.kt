package one.openbase.openteams.ui

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.AlternateEmail
import androidx.compose.material.icons.filled.AttachFile
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Code
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.ErrorOutline
import androidx.compose.material.icons.filled.FormatBold
import androidx.compose.material.icons.filled.FormatItalic
import androidx.compose.material.icons.filled.FormatStrikethrough
import androidx.compose.material.icons.filled.Link
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.Videocam
import androidx.compose.material.icons.filled.Photo
import androidx.compose.material.icons.filled.TextFormat
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.OffsetMapping
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.input.TransformedText
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import one.openbase.openteams.AppModel
import one.openbase.openteams.Draft
import one.openbase.openteams.Host
import one.openbase.openteams.R
import uniffi.openteams_engine.AttachmentState
import uniffi.openteams_engine.AttachmentView
import uniffi.openteams_engine.ConversationView
import uniffi.openteams_engine.EmojiChoice
import uniffi.openteams_engine.EmojiSearch
import uniffi.openteams_engine.Format
import uniffi.openteams_engine.MarkKind
import uniffi.openteams_engine.PersonView
import uniffi.openteams_engine.composerMarks
import uniffi.openteams_engine.emojiSearch
import uniffi.openteams_engine.emojiTyped
import uniffi.openteams_engine.everyoneMentions
import uniffi.openteams_engine.formatText
import uniffi.openteams_engine.markup
import uniffi.openteams_engine.mentionQuery
import uniffi.openteams_engine.mentionText

/**
 * The composer: grows to six lines, suggests people after `@`, an app's commands after `/` and
 * emoji after `:` and two letters of a name, takes photos and files (uploading at once), keeps a
 * draft per conversation, edits a message, and shows formatting as the message will look while
 * its Markdown stays the text.
 */
@Composable
fun Composer(model: AppModel, conv: ConversationView, thread: Boolean) {
    if (!conv.member && !thread) {
        Box(Modifier.fillMaxWidth().navigationBarsPadding().padding(12.dp), contentAlignment = Alignment.Center) {
            Button(onClick = { model.engine.join(conv.channel) }, modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.join_channel)) }
        }
        return
    }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val draftKey = if (thread) "${conv.channel}:${conv.thread}" else conv.channel
    var value by remember(draftKey) { mutableStateOf(TextFieldValue(model.drafts[draftKey]?.text.orEmpty())) }
    var mentions by remember(draftKey) { mutableStateOf(model.drafts[draftKey]?.mentions.orEmpty()) }
    var also by remember(draftKey) { mutableStateOf(false) }
    var formatting by remember { mutableStateOf(false) }
    var attachMenu by remember { mutableStateOf(false) }
    val editing = model.editing?.takeIf { it.first == thread }?.second
    val latestValue by rememberUpdatedState(value)
    val latestMentions by rememberUpdatedState(mentions)

    DisposableEffect(draftKey) {
        onDispose {
            val text = latestValue.text
            if (model.editing == null && text.isNotBlank()) model.drafts[draftKey] = Draft(text, latestMentions) else model.drafts.remove(draftKey)
        }
    }
    LaunchedEffect(editing?.id) {
        if (editing != null) {
            val text = markup(editing.spans)
            value = TextFieldValue(text, TextRange(text.length))
        }
    }
    LaunchedEffect(model.assistantDraft) {
        val draft = model.assistantDraft ?: return@LaunchedEffect
        if (draft.first == thread) {
            value = TextFieldValue(draft.second, TextRange(draft.second.length))
            model.assistantDraft = null
        }
    }

    fun change(typed: TextFieldValue) {
        val next = if (typed.text.length == value.text.length + 1) swapEmoji(typed) else typed
        val changed = next.text != value.text
        value = next
        if (changed && editing == null) model.engine.typed(thread, next.text)
    }

    val adopt: (List<android.net.Uri>) -> Unit = { uris ->
        if (uris.isNotEmpty()) scope.launch {
            val files = withContext(Dispatchers.IO) { uris.mapNotNull { Host.adopt(context, it, model.demo) } }
            if (files.isNotEmpty()) model.engine.attachFiles(thread, files)
        }
    }
    var recording by remember(draftKey) { mutableStateOf<Clip?>(null) }
    recording?.let { clip ->
        androidx.compose.runtime.key(draftKey) {
            CaptureClip(model, thread, clip) { recording = null }
        }
    }
    val photos = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia()) { adopt(it) }
    val documents = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { adopt(it) }

    val beforeCaret = value.text.substring(0, value.selection.start.coerceIn(0, value.text.length))
    val typedWord = value.text.trim()
    val commands = if (typedWord.startsWith("/") && typedWord.none { it.isWhitespace() }) conv.commands.filter { it.command.startsWith(typedWord.lowercase()) }.take(5) else emptyList()
    val query = if (commands.isEmpty()) mentionQuery(beforeCaret) else null
    val candidates = query?.let { model.engine.mentionCandidates(it).take(5) }.orEmpty()
    val everyone = query?.let { everyoneMentions(conv.kind, it) }.orEmpty()
    // A keyboard such as Gboard keeps the word being typed composing, so the name after `:` is searched while it is.
    val searched = remember(value.text, value.selection) {
        if (value.selection.collapsed) emojiSearch(value.text, value.selection.start.toUInt()) else null
    }
    val emoji = searched?.takeIf { commands.isEmpty() && candidates.isEmpty() && everyone.isEmpty() }

    fun pick(insert: String, person: PersonView?) {
        val q = query ?: return
        val start = beforeCaret.length - q.length - 1
        val text = value.text.substring(0, start) + insert + " " + value.text.substring(beforeCaret.length)
        if (person != null) mentions = mentions + (person.name to person)
        change(TextFieldValue(text, TextRange(start + insert.length + 1)))
    }

    fun pickEmoji(search: EmojiSearch, choice: EmojiChoice) {
        val start = search.start.toInt()
        val insert = choice.emoji + " "
        change(TextFieldValue(value.text.substring(0, start) + insert + value.text.substring(search.end.toInt()), TextRange(start + insert.length)))
    }

    fun apply(format: Format) {
        val edit = formatText(value.text, value.selection.min.toUInt(), value.selection.max.toUInt(), format)
        change(TextFieldValue(edit.text, TextRange(edit.start.toInt(), edit.end.toInt())))
    }

    val trimmed = value.text.trim()
    val refused = conv.attachments.any { it.state == AttachmentState.FAILED }
    val ready = (trimmed.isNotEmpty() || (conv.attachments.isNotEmpty() && editing == null)) && !refused

    fun submit() {
        var text = trimmed
        for ((name, person) in mentions.entries.sortedByDescending { it.key.length }) text = text.replace("@$name", mentionText(person).trim())
        if (editing != null) {
            if (text.isNotEmpty() && text != markup(editing.spans)) model.engine.edit(editing.id, text)
            model.editing = null
            value = TextFieldValue("")
            return
        }
        if (!ready) return
        model.engine.sendMessage(thread, text, also)
        value = TextFieldValue("")
        mentions = emptyMap()
        also = false
        model.drafts.remove(draftKey)
        model.engine.typed(thread, "")
    }

    Column(Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surface).navigationBarsPadding()) {
        HorizontalDivider()
        conv.typing?.let {
            Text(it, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp))
        }
        for (command in commands) {
            Suggestion(command.command, "${command.hint}  ·  ${command.app}", null) { change(TextFieldValue(command.command + " ", TextRange(command.command.length + 1))) }
        }
        for (person in candidates) {
            Suggestion(person.name, stringResource(if (person.online) R.string.active else R.string.away), person) { pick("@${person.name}", person) }
        }
        for (word in everyone) {
            Suggestion(word.text, word.about, null) { pick(word.text, null) }
        }
        if (emoji != null) {
            val typed = (emoji.end - emoji.start).toInt() - 1
            for (choice in emoji.choices) {
                EmojiSuggestion(choice, typed) { pickEmoji(emoji, choice) }
            }
        }
        if (editing != null) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Icon(Icons.Filled.Edit, contentDescription = null, modifier = Modifier.size(16.dp))
                Text(stringResource(R.string.editing_message), style = MaterialTheme.typography.labelLarge, modifier = Modifier.weight(1f))
                IconButton(onClick = { model.editing = null; value = TextFieldValue("") }) { Icon(Icons.Filled.Close, contentDescription = stringResource(R.string.cancel)) }
            }
        }
        if (conv.attachments.isNotEmpty()) {
            LazyRow(contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 12.dp, vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                items(conv.attachments, key = { it.id }) { file -> AttachmentChip(file) { model.engine.removeAttachment(thread, file.id) } }
            }
        }
        if (thread && editing == null) {
            Row(Modifier.clickable { also = !also }.padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Checkbox(also, onCheckedChange = { also = it })
                Text(stringResource(if (conv.direct) R.string.also_send_to_conversation else R.string.also_send_to_channel), style = MaterialTheme.typography.bodyMedium)
            }
        }
        if (formatting) {
            Row(Modifier.padding(horizontal = 8.dp)) {
                FormatButton(Icons.Filled.FormatBold, R.string.bold) { apply(Format.BOLD) }
                FormatButton(Icons.Filled.FormatItalic, R.string.italic) { apply(Format.ITALIC) }
                FormatButton(Icons.Filled.FormatStrikethrough, R.string.strikethrough) { apply(Format.STRIKE) }
                FormatButton(Icons.Filled.Code, R.string.code) { apply(Format.CODE) }
                FormatButton(Icons.Filled.Link, R.string.link) { apply(Format.LINK) }
            }
        }
        Row(Modifier.fillMaxWidth().padding(horizontal = 6.dp, vertical = 6.dp), verticalAlignment = Alignment.Bottom) {
            if (editing == null) {
                Box {
                    IconButton(onClick = { attachMenu = true }) { Icon(Icons.Filled.Add, contentDescription = stringResource(R.string.attach)) }
                    DropdownMenu(attachMenu, onDismissRequest = { attachMenu = false }) {
                        DropdownMenuItem(
                            text = { Text(stringResource(R.string.photos)) },
                            leadingIcon = { Icon(Icons.Filled.Photo, null) },
                            onClick = { attachMenu = false; photos.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo)) },
                        )
                        DropdownMenuItem(
                            text = { Text(stringResource(R.string.record_voice)) },
                            leadingIcon = { Icon(Icons.Filled.Mic, null) },
                            onClick = { attachMenu = false; recording = Clip.VOICE },
                        )
                        DropdownMenuItem(
                            text = { Text(stringResource(R.string.record_video)) },
                            leadingIcon = { Icon(Icons.Filled.Videocam, null) },
                            onClick = { attachMenu = false; recording = Clip.VIDEO },
                        )
                        DropdownMenuItem(
                            text = { Text(stringResource(R.string.files)) },
                            leadingIcon = { Icon(Icons.Filled.AttachFile, null) },
                            onClick = { attachMenu = false; documents.launch(arrayOf("*/*")) },
                        )
                        DropdownMenuItem(
                            text = { Text(stringResource(R.string.mention_someone)) },
                            leadingIcon = { Icon(Icons.Filled.AlternateEmail, null) },
                            onClick = {
                                attachMenu = false
                                val t = value.text
                                val add = if (t.isEmpty() || t.endsWith(" ") || t.endsWith("\n")) "@" else " @"
                                change(TextFieldValue(t + add, TextRange(t.length + add.length)))
                            },
                        )
                    }
                }
            }
            Box(
                Modifier
                    .weight(1f)
                    .heightIn(min = 40.dp)
                    .background(MaterialTheme.colorScheme.surfaceContainerHigh, RoundedCornerShape(20.dp))
                    .padding(horizontal = 14.dp, vertical = 10.dp),
                contentAlignment = Alignment.CenterStart,
            ) {
                if (value.text.isEmpty()) Text(conv.placeholder, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                val marks = rememberMarks(value)
                BasicTextField(
                    value = value,
                    onValueChange = ::change,
                    textStyle = MaterialTheme.typography.bodyLarge.copy(color = MaterialTheme.colorScheme.onSurface),
                    cursorBrush = SolidColor(MaterialTheme.colorScheme.onSurface),
                    maxLines = 6,
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                    visualTransformation = marks,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            IconButton(onClick = { formatting = !formatting }) {
                Icon(Icons.Filled.TextFormat, contentDescription = stringResource(R.string.format), tint = if (formatting) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant)
            }
            IconButton(onClick = ::submit, enabled = ready || (editing != null && trimmed.isNotEmpty())) {
                Icon(Icons.AutoMirrored.Filled.Send, contentDescription = stringResource(if (editing != null) R.string.save else R.string.send))
            }
        }
    }
}

/** `:tada:` and `:)` become their emoji as they are typed, as in Slack; not while a word is still being composed. */
private fun swapEmoji(typed: TextFieldValue): TextFieldValue {
    if (!typed.selection.collapsed || typed.composition != null) return typed
    val caret = typed.selection.start
    val swap = emojiTyped(typed.text, caret.toUInt()) ?: return typed
    val start = swap.start.toInt()
    val end = swap.end.toInt()
    return TextFieldValue(typed.text.substring(0, start) + swap.emoji + typed.text.substring(end), TextRange(caret - (end - start) + swap.emoji.length))
}

@Composable
private fun Suggestion(title: String, detail: String, person: PersonView?, pick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clickable(onClick = pick).padding(horizontal = 16.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        if (person != null) Avatar(person, 30.dp)
        Text(title, fontWeight = FontWeight.SemiBold, maxLines = 1)
        Text(detail, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** An emoji offered for the name being typed: the emoji, then its `:name:` with the typed letters in bold. */
@Composable
private fun EmojiSuggestion(choice: EmojiChoice, typed: Int, pick: () -> Unit) {
    val name = choice.name
    val from = choice.at.toInt().coerceIn(0, name.length)
    val to = (from + typed).coerceIn(from, name.length)
    val title = buildAnnotatedString {
        append(":")
        append(name.substring(0, from))
        withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(name.substring(from, to)) }
        append(name.substring(to))
        append(":")
    }
    Row(
        Modifier.fillMaxWidth().clickable(onClick = pick).padding(horizontal = 16.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(Modifier.size(30.dp), contentAlignment = Alignment.Center) { Text(choice.emoji, fontSize = 20.sp) }
        Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun FormatButton(icon: ImageVector, label: Int, action: () -> Unit) {
    IconButton(onClick = action) { Icon(icon, contentDescription = stringResource(label)) }
}

@Composable
private fun AttachmentChip(file: AttachmentView, remove: () -> Unit) {
    Surface(shape = RoundedCornerShape(10.dp), color = MaterialTheme.colorScheme.surfaceContainerHigh) {
        Row(Modifier.padding(start = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            when (file.state) {
                AttachmentState.UPLOADING -> CircularProgressIndicator(Modifier.size(14.dp), strokeWidth = 2.dp)
                AttachmentState.FAILED -> Icon(Icons.Filled.ErrorOutline, contentDescription = file.error, tint = MaterialTheme.colorScheme.error, modifier = Modifier.size(16.dp))
                AttachmentState.READY -> if (file.image) DiskImage(file.path, 24.dp, Modifier.size(24.dp)) {} else Icon(Icons.Filled.AttachFile, null, Modifier.size(16.dp))
            }
            Column(Modifier.padding(vertical = 6.dp)) {
                Text(file.name, style = MaterialTheme.typography.labelLarge, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.heightIn(max = 20.dp))
                Text(file.error ?: file.size, style = MaterialTheme.typography.labelSmall, color = if (file.error != null) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
            }
            IconButton(onClick = remove, modifier = Modifier.size(32.dp)) { Icon(Icons.Filled.Close, contentDescription = stringResource(R.string.remove), modifier = Modifier.size(16.dp)) }
        }
    }
}

/**
 * Draws the composer's formatting where the engine says it is: bold, italic, struck, code and
 * links as the message will look, the marks that carry them quieter. The text stays Markdown.
 */
@Composable
private fun rememberMarks(value: TextFieldValue): VisualTransformation {
    val quiet = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.55f)
    val tint = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.08f)
    val link = MaterialTheme.colorScheme.primary
    val text = value.text
    val marks = remember(text) { if (text.any { it in "*_~`[@>-" }) composerMarks(text) else emptyList() }
    return remember(marks, quiet, tint, link) {
        if (marks.isEmpty()) VisualTransformation.None
        else VisualTransformation { source ->
            val builder = AnnotatedString.Builder(source)
            for (m in marks) {
                val start = m.start.toInt().coerceIn(0, source.length)
                val end = m.end.toInt().coerceIn(start, source.length)
                val style = when (m.kind) {
                    MarkKind.BOLD -> SpanStyle(fontWeight = FontWeight.Bold)
                    MarkKind.ITALIC -> SpanStyle(fontStyle = FontStyle.Italic)
                    MarkKind.STRIKE -> SpanStyle(textDecoration = TextDecoration.LineThrough)
                    MarkKind.CODE, MarkKind.CODE_BLOCK -> SpanStyle(fontFamily = FontFamily.Monospace, background = tint)
                    MarkKind.LINK -> SpanStyle(color = link, textDecoration = TextDecoration.Underline)
                    MarkKind.MENTION -> SpanStyle(color = link, background = link.copy(alpha = 0.12f), fontWeight = FontWeight.Medium)
                    MarkKind.SIGN, MarkKind.HIDDEN, MarkKind.ADDRESS -> SpanStyle(color = quiet)
                }
                builder.addStyle(style, start, end)
            }
            TransformedText(builder.toAnnotatedString(), OffsetMapping.Identity)
        }
    }
}
