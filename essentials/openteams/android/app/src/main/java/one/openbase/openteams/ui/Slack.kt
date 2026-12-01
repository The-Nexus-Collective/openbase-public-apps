package one.openbase.openteams.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CalendarMonth
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TimePicker
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneOffset
import one.openbase.openteams.AppModel
import one.openbase.openteams.R
import uniffi.openteams_engine.ControlKind
import uniffi.openteams_engine.ControlView
import uniffi.openteams_engine.FieldValue
import uniffi.openteams_engine.FieldView
import uniffi.openteams_engine.FormView
import uniffi.openteams_engine.MessageView

/**
 * The buttons, choices and dates a Slack app put on its message. A tap goes to the app; a
 * question the app set comes first, and a button with an address opens it too.
 */
@OptIn(ExperimentalLayoutApi::class, ExperimentalMaterial3Api::class)
@Composable
fun SlackControls(model: AppModel, message: MessageView) {
    val uri = LocalUriHandler.current
    var asking by remember { mutableStateOf<ControlView?>(null) }
    var dating by remember { mutableStateOf<ControlView?>(null) }

    fun run(control: ControlView, value: String?) {
        control.url?.let { runCatching { uri.openUri(it) } }
        model.engine.press(message.id, control.blockId, control.actionId, value)
    }

    fun press(control: ControlView, value: String?) {
        if (control.confirm != null) asking = control else run(control, value)
    }

    FlowRow(Modifier.padding(top = 2.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        for (control in message.controls) {
            when (control.kind) {
                ControlKind.BUTTON -> OutlinedButton(
                    onClick = { press(control, control.value) },
                    colors = ButtonDefaults.outlinedButtonColors(contentColor = if (control.danger) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface),
                ) { Text(control.label) }
                ControlKind.CHOICE, ControlKind.CHOICES -> Box {
                    var open by remember { mutableStateOf(false) }
                    val shown = control.options.firstOrNull { it.value == control.initial }?.label ?: control.label.ifEmpty { stringResource(R.string.choose) }
                    OutlinedButton(onClick = { open = true }) { Text(shown) }
                    DropdownMenu(open, onDismissRequest = { open = false }) {
                        for (option in control.options) DropdownMenuItem(text = { Text(option.label) }, onClick = { open = false; press(control, option.value) })
                    }
                }
                ControlKind.DATE, ControlKind.TIME -> OutlinedButton(onClick = { dating = control }) {
                    Icon(if (control.kind == ControlKind.TIME) Icons.Filled.Schedule else Icons.Filled.CalendarMonth, null, Modifier.size(16.dp))
                    Text(control.initial ?: control.label.ifEmpty { stringResource(R.string.pick_a_date) }, Modifier.padding(start = 6.dp))
                }
                ControlKind.TEXT, ControlKind.UNSUPPORTED -> Unit
            }
        }
    }
    asking?.let { control ->
        val confirm = control.confirm
        AlertDialog(
            onDismissRequest = { asking = null },
            title = { Text(confirm?.title.orEmpty()) },
            text = { Text(confirm?.text.orEmpty()) },
            confirmButton = { TextButton(onClick = { asking = null; run(control, control.value) }) { Text(confirm?.confirm ?: "OK") } },
            dismissButton = { TextButton(onClick = { asking = null }) { Text(confirm?.deny ?: stringResource(R.string.cancel)) } },
        )
    }
    dating?.let { control ->
        if (control.kind == ControlKind.TIME) {
            val start = control.initial?.let { runCatching { LocalTime.parse(it) }.getOrNull() } ?: LocalTime.now()
            val state = rememberTimePickerState(start.hour, start.minute, true)
            AlertDialog(
                onDismissRequest = { dating = null },
                text = { TimePicker(state) },
                confirmButton = { TextButton(onClick = { dating = null; run(control, "%02d:%02d".format(state.hour, state.minute)) }) { Text(stringResource(R.string.apply)) } },
                dismissButton = { TextButton(onClick = { dating = null }) { Text(stringResource(R.string.cancel)) } },
            )
        } else {
            val start = control.initial?.let { runCatching { LocalDate.parse(it) }.getOrNull() } ?: LocalDate.now()
            val state = rememberDatePickerState(initialSelectedDateMillis = start.atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli())
            DatePickerDialog(
                onDismissRequest = { dating = null },
                confirmButton = {
                    TextButton(onClick = {
                        dating = null
                        state.selectedDateMillis?.let { run(control, Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate().toString()) }
                    }) { Text(stringResource(R.string.apply)) }
                },
                dismissButton = { TextButton(onClick = { dating = null }) { Text(stringResource(R.string.cancel)) } },
            ) { DatePicker(state) }
        }
    }
}

/** Under an answer only the person sees: says so and takes it away. */
@Composable
fun OnlyYou(model: AppModel, message: MessageView) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Icon(Icons.Filled.Visibility, null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(14.dp))
        Text(stringResource(R.string.only_visible_to_you), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(start = 4.dp))
        TextButton(onClick = { model.engine.dismiss(message.id) }) { Text(stringResource(R.string.hide)) }
    }
}

/** A form a Slack app opened: its fields, what the app said is wrong, Send and Close. */
@Composable
fun SlackForm(model: AppModel, form: FormView) {
    var values by remember(form.id) { mutableStateOf(form.fields.associate { it.actionId to it.values }) }
    val entered = form.fields.map { FieldValue(it.actionId, values[it.actionId] ?: it.values) }
    AlertDialog(
        onDismissRequest = { if (!form.busy) model.engine.closeForm(form.id) },
        title = { Text(form.title) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                form.problem?.let {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Filled.Warning, null, tint = MaterialTheme.colorScheme.error)
                        Text(it, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(start = 6.dp))
                    }
                }
                if (form.text.isNotEmpty()) Text(form.text)
                for (field in form.fields) {
                    SlackField(field, values[field.actionId] ?: field.values) { values = values + (field.actionId to it) }
                }
                for (button in form.buttons) {
                    TextButton(onClick = { model.engine.pressInForm(form.id, button.blockId, button.actionId, entered) }) {
                        Text(button.label, color = if (button.danger) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary)
                    }
                }
            }
        },
        confirmButton = {
            form.submit?.let { submit ->
                if (form.busy) CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
                else TextButton(onClick = { model.engine.submitForm(form.id, entered) }) { Text(submit) }
            }
        },
        dismissButton = { TextButton(onClick = { model.engine.closeForm(form.id) }, enabled = !form.busy) { Text(form.close) } },
    )
}

@Composable
private fun SlackField(field: FieldView, values: List<String>, change: (List<String>) -> Unit) {
    val label = if (field.optional) stringResource(R.string.optional_field, field.label) else field.label
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        when (field.kind) {
            ControlKind.TEXT, ControlKind.DATE, ControlKind.TIME -> OutlinedTextField(
                values.firstOrNull().orEmpty(),
                { change(if (it.isEmpty()) emptyList() else listOf(it)) },
                label = { Text(label) },
                placeholder = { Text(field.placeholder) },
                singleLine = !field.multiline,
                minLines = if (field.multiline) 3 else 1,
                isError = field.error != null,
                modifier = Modifier.fillMaxWidth(),
            )
            ControlKind.CHOICE -> {
                Text(label, style = MaterialTheme.typography.labelLarge)
                Box {
                    var open by remember { mutableStateOf(false) }
                    OutlinedButton(onClick = { open = true }) {
                        Text(field.options.firstOrNull { it.value == values.firstOrNull() }?.label ?: field.placeholder.ifEmpty { stringResource(R.string.choose) })
                    }
                    DropdownMenu(open, onDismissRequest = { open = false }) {
                        for (option in field.options) DropdownMenuItem(text = { Text(option.label) }, onClick = { open = false; change(listOf(option.value)) })
                    }
                }
            }
            ControlKind.CHOICES -> {
                Text(label, style = MaterialTheme.typography.labelLarge)
                for (option in field.options) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(option.value in values, onCheckedChange = { on -> change(if (on) values + option.value else values - option.value) })
                        Text(option.label)
                    }
                }
            }
            ControlKind.BUTTON, ControlKind.UNSUPPORTED -> Text(label, style = MaterialTheme.typography.labelLarge)
        }
        val note = field.error ?: field.hint.takeIf { it.isNotEmpty() }
        if (note != null) Text(note, style = MaterialTheme.typography.bodySmall, color = if (field.error != null) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant)
    }
}
