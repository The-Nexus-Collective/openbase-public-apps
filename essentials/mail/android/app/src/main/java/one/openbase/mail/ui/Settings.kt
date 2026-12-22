package one.openbase.mail.ui

import android.net.Uri
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import kotlinx.coroutines.delay
import one.openbase.mail.AppModel
import one.openbase.mail.R
import uniffi.openmail_engine.Density
import uniffi.openmail_engine.MailAccountView
import uniffi.openmail_engine.ReadingPane
import uniffi.openmail_engine.WorkspaceSettingsView

/**
 * The person's Mail settings, as on the web: how long a sent mail can be taken back, how the
 * list and the reader look, and per workspace the signature, recognising bookings and the
 * mailboxes they can use.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SettingsScreen(model: AppModel) {
    val close = { model.settingsOpen = false }
    Dialog(onDismissRequest = close, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        Scaffold(
            topBar = {
                TopAppBar(
                    navigationIcon = { IconButton(onClick = close) { Icon(Icons.Outlined.Close, stringResource(R.string.done)) } },
                    title = { Text(stringResource(R.string.settings)) },
                )
            },
        ) { padding ->
            Column(Modifier.padding(padding).fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 24.dp)) {
                Preferences(model)
                model.engine.mailSettingsUrl()?.let { address ->
                    TextButton(onClick = { model.browse(Uri.parse(address)) }, modifier = Modifier.padding(horizontal = 8.dp)) {
                        Text(stringResource(R.string.manage_mail_accounts))
                    }
                }
                for (workspace in model.settings.workspaces) {
                    HorizontalDivider(Modifier.padding(vertical = 8.dp))
                    WorkspaceSettings(model, workspace, model.mailboxes.sections.firstOrNull { it.workspace == workspace.workspace }?.accounts.orEmpty())
                }
            }
        }
    }
}

/** Undo, density and the layout change together, the same in every workspace. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun Preferences(model: AppModel) {
    val settings = model.settings
    val set = { undo: UInt, density: Density, pane: ReadingPane -> model.engine.setPreferences(undo, density, pane) }
    var undoOpen by remember { mutableStateOf(false) }
    val undoLabel = @Composable { seconds: UInt ->
        if (seconds == 0u) stringResource(R.string.off) else pluralStringResource(R.plurals.seconds, seconds.toInt(), seconds.toInt())
    }
    Box {
        ListItem(
            headlineContent = { Text(stringResource(R.string.undo_send)) },
            supportingContent = { Text(stringResource(R.string.undo_send_detail)) },
            trailingContent = { Text(undoLabel(settings.undoSeconds), color = MaterialTheme.colorScheme.primary) },
            modifier = Modifier.clickable { undoOpen = true },
        )
        DropdownMenu(expanded = undoOpen, onDismissRequest = { undoOpen = false }, modifier = Modifier.align(Alignment.CenterEnd)) {
            for (seconds in listOf(0u, 5u, 10u, 20u, 30u)) {
                DropdownMenuItem(text = { Text(undoLabel(seconds)) }, onClick = {
                    undoOpen = false
                    set(seconds, settings.density, settings.readingPane)
                })
            }
        }
    }
    Choice(
        stringResource(R.string.list_density),
        null,
        listOf(Density.COMFORTABLE to stringResource(R.string.density_default), Density.COMPACT to stringResource(R.string.compact)),
        settings.density,
    ) { set(settings.undoSeconds, it, settings.readingPane) }
    // The list and the mail side by side fit only a wide screen.
    if (LocalConfiguration.current.screenWidthDp >= 600) {
        Choice(
            stringResource(R.string.reading_layout),
            stringResource(R.string.reading_layout_detail),
            listOf(ReadingPane.SPLIT to stringResource(R.string.split_view), ReadingPane.LIST to stringResource(R.string.full_width_list)),
            settings.readingPane,
        ) { set(settings.undoSeconds, settings.density, it) }
    }
}

@Composable
private fun <T> Choice(title: String, detail: String?, options: List<Pair<T, String>>, chosen: T, onChoose: (T) -> Unit) {
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
        Text(title, style = MaterialTheme.typography.bodyLarge)
        detail?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(top = 8.dp)) {
            options.forEachIndexed { index, (value, label) ->
                SegmentedButton(
                    selected = value == chosen,
                    onClick = { onChoose(value) },
                    shape = SegmentedButtonDefaults.itemShape(index, options.size),
                ) { Text(label) }
            }
        }
    }
}

/** One workspace's signature, bookings and mailboxes. */
@Composable
private fun WorkspaceSettings(model: AppModel, workspace: WorkspaceSettingsView, accounts: List<MailAccountView>) {
    var signature by remember(workspace.workspace) { mutableStateOf(workspace.signature) }
    // The signature as the engine last had it; text that differs is the person's own edit.
    var known by remember(workspace.workspace) { mutableStateOf(workspace.signature) }
    if (workspace.signature != known) {
        if (signature == known) signature = workspace.signature
        known = workspace.signature
    }
    val current by rememberUpdatedState(workspace)
    val save = { text: String -> model.engine.setWorkspaceSettings(current.workspace, text) }
    LaunchedEffect(signature) {
        if (signature == current.signature) return@LaunchedEffect
        delay(1000)
        save(signature)
    }
    val latest by rememberUpdatedState(signature)
    DisposableEffect(workspace.workspace) {
        onDispose { if (latest != current.signature) save(latest) }
    }

    Column {
        Text(
            workspace.name,
            style = MaterialTheme.typography.titleSmall,
            color = MaterialTheme.colorScheme.primary,
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
        )
        OutlinedTextField(
            signature,
            { signature = it },
            label = { Text(stringResource(R.string.signature)) },
            modifier = Modifier.fillMaxWidth().heightIn(min = 96.dp).padding(horizontal = 16.dp),
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
        )
        ListItem(
            headlineContent = { Text(stringResource(R.string.recognise_bookings_with_ai)) },
            trailingContent = {
                Switch(workspace.aiBookings, { on -> model.engine.setAiBookings(workspace.workspace, on) })
            },
        )
        for (account in accounts) {
            ListItem(
                headlineContent = { Text(if (account.shared) account.name else stringResource(R.string.your_mailbox)) },
                supportingContent = { Text(account.address) },
                trailingContent = if (account.canSend) null else ({ Text(stringResource(R.string.read_only), color = MaterialTheme.colorScheme.onSurfaceVariant) }),
            )
        }
        Text(
            stringResource(if (model.demo) R.string.demo_bookings else R.string.signature_detail),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(horizontal = 16.dp),
        )
    }
}

/** Where in Drive something of the open mail is saved: the person's own files and their folders. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DrivePicker(model: AppModel) {
    val drive = model.drive ?: return
    ModalBottomSheet(onDismissRequest = { model.engine.closeDrive() }, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.navigationBarsPadding()) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                if (drive.folder != null) {
                    IconButton(onClick = { model.engine.browseDrive(drive.path.dropLast(1).lastOrNull()?.id) }) {
                        Icon(Icons.AutoMirrored.Outlined.ArrowBack, stringResource(R.string.back))
                    }
                }
                Text(
                    drive.path.lastOrNull()?.name ?: stringResource(R.string.my_files),
                    style = MaterialTheme.typography.titleMedium,
                    modifier = Modifier.weight(1f).padding(horizontal = 12.dp),
                )
                TextButton(onClick = { model.engine.closeDrive() }) { Text(stringResource(R.string.cancel)) }
            }
            HorizontalDivider()
            Box(Modifier.fillMaxWidth().heightIn(min = 160.dp, max = 420.dp)) {
                when {
                    drive.loading -> CircularProgressIndicator(Modifier.align(Alignment.Center))
                    drive.error != null -> Text(drive.error.orEmpty(), color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(16.dp))
                    drive.folders.isEmpty() -> Text(stringResource(R.string.no_folders_here), color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(16.dp))
                    else -> LazyColumn {
                        items(drive.folders, key = { it.id }) { folder ->
                            ListItem(
                                leadingContent = { Icon(Icons.Outlined.Folder, null) },
                                headlineContent = { Text(folder.name) },
                                modifier = Modifier.clickable { model.engine.browseDrive(folder.id) },
                            )
                        }
                    }
                }
            }
            Button(
                onClick = { model.driveItem?.let { model.engine.saveToDrive(it, drive.folder) } },
                enabled = !drive.loading && drive.writable && model.driveItem != null,
                modifier = Modifier.fillMaxWidth().padding(16.dp),
            ) { Text(stringResource(R.string.save_here)) }
        }
    }
}
