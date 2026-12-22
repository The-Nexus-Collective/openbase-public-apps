package one.openbase.meet.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Videocam
import androidx.compose.material.icons.outlined.DoNotTouch
import androidx.compose.material.icons.outlined.Link
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import one.openbase.meet.AppModel
import one.openbase.meet.R
import uniffi.openmeet_engine.EnterState
import uniffi.openmeet_engine.EnterView

/** A new meeting the person hosts, in one of their workspaces; at once or for later. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NewMeetingSheet(model: AppModel) {
    var title by remember { mutableStateOf("") }
    var chosen by remember { mutableStateOf<String?>(null) }
    val workspace = model.workspaceFor(chosen)
    fun create(join: Boolean) {
        if (workspace.isEmpty()) return
        model.engine.create(workspace, title.trim(), join)
        model.showsNew = false
    }
    ModalBottomSheet(onDismissRequest = { model.showsNew = false }, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).navigationBarsPadding().padding(bottom = 16.dp)) {
            Text(stringResource(R.string.new_meeting), style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(horizontal = 16.dp))
            OutlinedTextField(
                title,
                onValueChange = { title = it },
                label = { Text(stringResource(R.string.title_optional)) },
                singleLine = true,
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
                modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
            )
            WorkspacePicker(model, workspace) { chosen = it }
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Button(
                    onClick = { create(join = true) },
                    colors = ButtonDefaults.buttonColors(containerColor = Action, contentColor = Color.White),
                    modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                ) {
                    Icon(Icons.Filled.Videocam, contentDescription = null, modifier = Modifier.padding(end = 8.dp))
                    Text(stringResource(R.string.start_now))
                }
                OutlinedButton(onClick = { create(join = false) }, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                    Icon(Icons.Outlined.Link, contentDescription = null, modifier = Modifier.padding(end = 8.dp))
                    Text(stringResource(R.string.create_for_later))
                }
                OutlinedButton(onClick = {
                    model.showsNew = false
                    model.planning = Planning(workspace, title = title.trim())
                }, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                    Text(stringResource(R.string.schedule_calendar))
                }
            }
            SectionNote(stringResource(R.string.you_host_it))
        }
    }
}

/** Getting into a meeting by its code or link. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun JoinSheet(model: AppModel) {
    var code by remember { mutableStateOf("") }
    var chosen by remember { mutableStateOf<String?>(null) }
    val workspace = model.workspaceFor(chosen)
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) {
        model.joinError = null
        focus.requestFocus()
    }
    val invalid = stringResource(R.string.invalid_entry)
    fun join() {
        val text = code.trim()
        if (text.isEmpty() || workspace.isEmpty()) return
        if (model.entering != null) return
        model.joinError = if (uniffi.openmeet_engine.validMeetingEntry(text)) null else invalid
        if (model.joinError == null) model.engine.enter(workspace, text, false)
    }
    ModalBottomSheet(onDismissRequest = { model.engine.cancelEnter(); model.showsJoin = false }, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).navigationBarsPadding().padding(bottom = 16.dp)) {
            Text(stringResource(R.string.join_with_a_code), style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(horizontal = 16.dp))
            OutlinedTextField(
                code,
                onValueChange = { code = it; model.joinError = null },
                enabled = model.entering == null,
                isError = model.joinError != null,
                placeholder = { Text(stringResource(R.string.code_or_link)) },
                supportingText = { Text(model.joinError ?: stringResource(R.string.the_code_is_in_the_link)) },
                singleLine = true,
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false, keyboardType = KeyboardType.Uri, imeAction = ImeAction.Go),
                keyboardActions = KeyboardActions(onGo = { join() }),
                modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp).focusRequester(focus),
            )
            if (model.entering == null) WorkspacePicker(model, workspace) { chosen = it; model.joinError = null }
            else Text(stringResource(R.string.getting_you_in), modifier = Modifier.padding(16.dp))
            Button(
                onClick = ::join,
                enabled = model.entering == null && code.isNotBlank() && workspace.isNotEmpty(),
                colors = ButtonDefaults.buttonColors(containerColor = Action, contentColor = Color.White),
                modifier = Modifier.fillMaxWidth().padding(16.dp).heightIn(min = 48.dp),
            ) { Text(stringResource(R.string.join)) }
        }
    }
}

/** While the app or a host decides whether the person may come in. */
@Composable
fun EnteringDialog(model: AppModel, entering: EnterView) {
    Dialog(onDismissRequest = { model.engine.cancelEnter() }, properties = DialogProperties(dismissOnClickOutside = false)) {
        Surface(shape = MaterialTheme.shapes.extraLarge, tonalElevation = 6.dp) {
            Column(
                Modifier.widthIn(min = 280.dp).padding(28.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                when (entering.state) {
                    EnterState.ASKING, EnterState.WAITING -> {
                        CircularProgressIndicator()
                        Text(
                            stringResource(if (entering.state == EnterState.ASKING) R.string.getting_you_in else R.string.waiting_for_a_host),
                            textAlign = TextAlign.Center,
                        )
                    }
                    EnterState.DECLINED -> {
                        Icon(Icons.Outlined.DoNotTouch, contentDescription = null, modifier = Modifier.size(44.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                        Text(stringResource(R.string.a_host_did_not_let_you_in), textAlign = TextAlign.Center)
                        Button(onClick = { model.engine.enter(entering.workspace, entering.code, true) }) { Text(stringResource(R.string.ask_again)) }
                    }
                }
                Text(entering.code, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Medium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                TextButton(onClick = { model.engine.cancelEnter() }) { Text(stringResource(R.string.cancel)) }
            }
        }
    }
}
