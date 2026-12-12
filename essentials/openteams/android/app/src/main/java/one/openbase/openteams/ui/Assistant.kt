package one.openbase.openteams.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Error
import androidx.compose.material.icons.filled.OpenInFull
import androidx.compose.material.icons.filled.PanTool
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import one.openbase.openteams.AppModel
import one.openbase.openteams.R
import uniffi.openteams_engine.AssistantChatView
import uniffi.openteams_engine.AssistantLineKind
import uniffi.openteams_engine.AssistantLineView
import uniffi.openteams_engine.AssistantConsentView
import uniffi.openteams_engine.AssistantPendingView
import uniffi.openteams_engine.AssistantPlace
import uniffi.openteams_engine.StepState

/** The person's assistant on its own screen: one chat, or every chat to search. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AssistantScreen(model: AppModel) {
    val a = model.assistant
    // The composer takes the navigation bar's and the keyboard's insets itself.
    Scaffold(
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        topBar = {
            TopAppBar(
                navigationIcon = { IconButton(onClick = { model.back() }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, stringResource(R.string.back)) } },
                title = {
                    Column {
                        Text(if (a.place == AssistantPlace.ALL) stringResource(R.string.chats_with, a.name) else a.chat.title.ifEmpty { a.name }, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        if (a.place != AssistantPlace.ALL) Text(stringResource(R.string.only_visible_with, a.name), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                },
                actions = {
                    if (a.place != AssistantPlace.ALL) IconButton(onClick = { model.engine.allAssistantChats() }) { Icon(Icons.AutoMirrored.Filled.List, stringResource(R.string.all_chats)) }
                    IconButton(onClick = { model.engine.newAssistantChat() }) { Icon(Icons.Filled.Edit, stringResource(R.string.new_chat)) }
                },
            )
        },
    ) { padding ->
        Column(Modifier.padding(padding).fillMaxSize().imePadding()) {
            if (a.place == AssistantPlace.ALL) AllChats(model) else AssistantChat(model, a.chat, beside = false)
        }
    }
}

/** The assistant over the open conversation, which it sees. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AssistantSheet(model: AppModel) {
    val a = model.assistant
    ModalBottomSheet(onDismissRequest = { model.engine.closeAssistant() }, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.fillMaxHeight(0.92f).imePadding()) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f).padding(start = 8.dp)) {
                    Text(a.name, style = MaterialTheme.typography.titleMedium)
                    Text(
                        a.chat.context?.let { stringResource(R.string.sees_with_you, it) } ?: stringResource(R.string.your_assistant),
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                    )
                }
                a.chat.id?.let { id -> IconButton(onClick = { model.engine.openAssistant(id) }) { Icon(Icons.Filled.OpenInFull, stringResource(R.string.open_large)) } }
                IconButton(onClick = { model.engine.closeAssistant() }) { Icon(Icons.Filled.Close, stringResource(R.string.close)) }
            }
            HorizontalDivider()
            AssistantChat(model, a.chat, beside = true)
        }
    }
}

@Composable
private fun AssistantChat(model: AppModel, chat: AssistantChatView, beside: Boolean) {
    val state = rememberLazyListState()
    val count = chat.lines.size + chat.pending.size + (if (chat.consent != null) 1 else 0)
    LaunchedEffect(count, chat.lines.lastOrNull()?.spans?.size) { if (count > 0) state.animateScrollToItem(count) }
    Column(Modifier.fillMaxSize()) {
        LazyColumn(state = state, modifier = Modifier.weight(1f), contentPadding = androidx.compose.foundation.layout.PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            chat.about?.let { about -> item { MessageRow(model, about, thread = true) } }
            if (chat.lines.isEmpty() && !chat.loading) item { Intro(model, beside, chat.context) }
            items(chat.lines, key = { it.id }) { line -> Line(model, line) }
            items(chat.pending, key = { "p:${it.id}" }) { pending -> Pending(model, pending) }
            chat.consent?.let { consent -> item(key = "consent") { Consent(model, consent) } }
            if (chat.loading) item { Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) { CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 2.dp) } }
        }
        Input(model, chat)
    }
}

@Composable
private fun Intro(model: AppModel, beside: Boolean, context: String?) {
    val name = model.assistant.name
    val starts = if (beside) listOf(stringResource(R.string.assistant_start_summary), stringResource(R.string.assistant_start_open), stringResource(R.string.assistant_start_draft))
    else listOf(stringResource(R.string.assistant_start_what), stringResource(R.string.assistant_start_missed))
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(
            if (beside) stringResource(R.string.ask_about, name, context ?: stringResource(R.string.this_conversation)) else stringResource(R.string.chat_with, name),
            style = MaterialTheme.typography.titleLarge,
            fontWeight = FontWeight.SemiBold,
        )
        Text(
            if (beside) stringResource(R.string.assistant_beside_detail, name) else stringResource(R.string.assistant_detail),
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        for (start in starts) OutlinedButton(onClick = { model.engine.sendToAssistant(start) }) { Text(start) }
    }
}

@Composable
private fun Line(model: AppModel, line: AssistantLineView) {
    when (line.kind) {
        AssistantLineKind.MINE -> Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
            Surface(shape = RoundedCornerShape(16.dp), color = MaterialTheme.colorScheme.surfaceContainerHigh, modifier = Modifier.widthIn(max = 320.dp)) {
                Text(rich(line.spans), modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp))
            }
        }
        AssistantLineKind.REPLY -> Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            for (step in line.steps) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    when (step.state) {
                        StepState.RUNNING -> CircularProgressIndicator(Modifier.size(12.dp), strokeWidth = 1.5.dp)
                        StepState.DONE -> Icon(Icons.Filled.CheckCircle, null, tint = PresenceGreen, modifier = Modifier.size(14.dp))
                        StepState.FAILED -> Icon(Icons.Filled.Error, null, tint = MaterialTheme.colorScheme.error, modifier = Modifier.size(14.dp))
                        StepState.WAITING -> Icon(Icons.Filled.PanTool, null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(14.dp))
                    }
                    Text(step.label, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            if (line.spans.isNotEmpty()) Text(rich(line.spans) { model.showProfile(it) })
            else if (line.streaming) WritingDots()
        }
        AssistantLineKind.ERROR -> Text(rich(line.spans), color = MaterialTheme.colorScheme.error)
    }
}

@Composable
private fun WritingDots() {
    var n by remember { mutableStateOf(1) }
    LaunchedEffect(Unit) { while (true) { delay(400); n = n % 3 + 1 } }
    Text("•".repeat(n), color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
private fun Pending(model: AppModel, pending: AssistantPendingView) {
    Surface(shape = RoundedCornerShape(14.dp), color = MaterialTheme.colorScheme.surfaceContainer) {
        Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Icon(Icons.Filled.PanTool, null, modifier = Modifier.size(16.dp))
                Text(stringResource(R.string.would_like_to_change, model.assistant.name), style = MaterialTheme.typography.titleSmall)
            }
            Text(pending.summary)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.End)) {
                if (pending.deciding) CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
                else {
                    OutlinedButton(onClick = { model.engine.decideAssistant(pending.id, false) }) { Text(stringResource(R.string.decline)) }
                    Button(onClick = { model.engine.decideAssistant(pending.id, true) }) { Text(stringResource(R.string.allow)) }
                }
            }
        }
    }
}

/** Asked once before the assistant sends anything to the AI; "Not now" sends nothing. */
@Composable
private fun Consent(model: AppModel, consent: AssistantConsentView) {
    Surface(shape = RoundedCornerShape(14.dp), color = MaterialTheme.colorScheme.secondaryContainer) {
        Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(consent.title, style = MaterialTheme.typography.titleSmall)
            Text(consent.text)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.End)) {
                OutlinedButton(onClick = { model.engine.answerAssistantConsent(false) }) { Text(consent.no) }
                Button(onClick = { model.engine.answerAssistantConsent(true) }) { Text(consent.yes) }
            }
        }
    }
}

@Composable
private fun Input(model: AppModel, chat: AssistantChatView) {
    var text by remember { mutableStateOf("") }
    Row(Modifier.fillMaxWidth().navigationBarsPadding().padding(8.dp), verticalAlignment = Alignment.Bottom) {
        OutlinedTextField(
            text,
            { text = it },
            placeholder = { Text(chat.placeholder, maxLines = 1, overflow = TextOverflow.Ellipsis) },
            maxLines = 6,
            shape = RoundedCornerShape(20.dp),
            modifier = Modifier.weight(1f),
        )
        if (chat.busy) {
            IconButton(onClick = { model.engine.stopAssistant() }) { Icon(Icons.Filled.Stop, stringResource(R.string.stop)) }
        } else {
            IconButton(onClick = { model.engine.sendToAssistant(text.trim()); text = "" }, enabled = text.isNotBlank()) {
                Icon(Icons.AutoMirrored.Filled.Send, stringResource(R.string.send))
            }
        }
    }
}

@Composable
private fun AllChats(model: AppModel) {
    var query by remember { mutableStateOf("") }
    LaunchedEffect(query) {
        delay(220)
        model.engine.searchAssistantChats(query)
    }
    val a = model.assistant
    val chats = if (query.isEmpty()) a.chats else a.found
    OutlinedTextField(
        query,
        { query = it },
        leadingIcon = { Icon(Icons.Filled.Search, null) },
        placeholder = { Text(stringResource(R.string.search_chats)) },
        singleLine = true,
        shape = RoundedCornerShape(14.dp),
        modifier = Modifier.fillMaxWidth().padding(16.dp),
    )
    if (chats.isEmpty() && !a.searching) {
        Empty(stringResource(if (query.isEmpty()) R.string.no_chats else R.string.nothing_found), "")
        return
    }
    LazyColumn {
        items(chats, key = { it.id }) { chat ->
            Row(
                Modifier.fillMaxWidth().clickable { model.engine.openAssistant(chat.id) }.padding(horizontal = 16.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Column(Modifier.weight(1f)) {
                    Text(chat.title, maxLines = 1, overflow = TextOverflow.Ellipsis, fontWeight = if (chat.waiting > 0u) FontWeight.SemiBold else FontWeight.Normal)
                    Text(chat.`when`, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                if (chat.running) CircularProgressIndicator(Modifier.size(14.dp), strokeWidth = 1.5.dp)
                if (chat.waiting > 0u) CountBadge(chat.waiting.toInt())
            }
        }
    }
}
