package one.openbase.meet.ui

import android.app.DatePickerDialog
import android.app.TimePickerDialog
import android.content.Context
import android.text.format.DateFormat
import android.view.ContextThemeWrapper
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import java.time.Instant
import java.time.ZoneId
import java.time.format.TextStyle
import java.util.Date
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import one.openbase.meet.AppModel
import one.openbase.meet.R
import uniffi.openmeet_engine.Failed
import uniffi.openmeet_engine.MeetingPlan
import uniffi.openmeet_engine.PlanDraft
import uniffi.openmeet_engine.PlanGuest
import uniffi.openmeet_engine.Repeat
import uniffi.openmeet_engine.mailAddresses

data class Planning(val workspace: String, val key: String? = null, val title: String = "")

@Composable
fun PlanSheet(model: AppModel, planning: Planning) {
    val scope = rememberCoroutineScope()
    // A dialog's own context speaks the phone's language, not the account's.
    val localized = LocalContext.current
    var draft by remember(planning) { mutableStateOf<PlanDraft?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }
    var saving by remember { mutableStateOf(false) }
    LaunchedEffect(planning) {
        try {
            draft = withContext(Dispatchers.IO) { model.engine.planDraft(planning.workspace, planning.key) }
        } catch (error: Failed) { problem = error.message }
    }
    Dialog(onDismissRequest = { if (!saving) model.planning = null }) {
        Surface(shape = MaterialTheme.shapes.extraLarge) {
            Column(Modifier.verticalScroll(rememberScrollState()).padding(20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(stringResource(if (planning.key == null) R.string.schedule_meeting else R.string.edit_event), style = MaterialTheme.typography.titleLarge)
                Text(model.account.workspaces.firstOrNull { it.id == planning.workspace }?.name.orEmpty())
                val loaded = draft
                if (loaded == null && problem == null) CircularProgressIndicator()
                if (loaded != null && loaded.calendars.isEmpty()) Text(stringResource(R.string.no_calendar))
                if (loaded != null && loaded.calendars.isNotEmpty()) {
                    var plan by remember(loaded) {
                        mutableStateOf(if (planning.key == null) loaded.plan.copy(title = planning.title) else loaded.plan)
                    }
                    var addresses by remember { mutableStateOf(plan.guests.joinToString(", ") { it.address }) }
                    val canSend = loaded.calendars.any { it.id == plan.calendar && it.canSend }
                    OutlinedTextField(plan.title, { plan = plan.copy(title = it) }, label = { Text(stringResource(R.string.title)) }, singleLine = true)
                    Dates(plan, localized) { plan = it }
                    val repeats = Repeat.entries.filter { it != Repeat.KEPT || loaded.plan.repeat == Repeat.KEPT }
                    Pick(stringResource(R.string.repeat), plan.repeat, repeats, { repeatName(it, plan.start, localized) }) { plan = plan.copy(repeat = it) }
                    Pick(stringResource(R.string.calendar), plan.calendar, loaded.calendars.map { it.id }, { id ->
                        loaded.calendars.firstOrNull { it.id == id }?.label.orEmpty()
                    }) { plan = plan.copy(calendar = it) }
                    if (canSend) {
                        OutlinedTextField(addresses, { addresses = it }, label = { Text(stringResource(R.string.guest_addresses)) })
                        Text(stringResource(R.string.guest_note), style = MaterialTheme.typography.bodySmall)
                    } else Text(stringResource(R.string.no_invitations))
                    OutlinedTextField(plan.notes, { plan = plan.copy(notes = it) }, label = { Text(stringResource(R.string.notes)) })
                    Button(enabled = !saving, onClick = {
                        val input = plan
                        val typed = addresses.trim()
                        saving = true
                        problem = null
                        scope.launch {
                            try {
                                withContext(Dispatchers.IO) {
                                    val guests = if (canSend && typed.isNotEmpty()) mailAddresses(typed).map { email ->
                                        input.guests.find { it.address.equals(email, ignoreCase = true) } ?: PlanGuest(email, "")
                                    } else emptyList()
                                    model.engine.plan(planning.workspace, planning.key, input.copy(guests = guests))
                                }
                                model.planning = null
                            } catch (error: Failed) {
                                problem = error.message
                                saving = false
                            }
                        }
                    }, modifier = Modifier.fillMaxWidth()) {
                        Text(stringResource(if (planning.key == null) R.string.schedule else R.string.save))
                    }
                }
                problem?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                TextButton(enabled = !saving, onClick = { model.planning = null }) { Text(stringResource(R.string.cancel)) }
            }
        }
    }
}

@Composable
private fun Dates(plan: MeetingPlan, localized: Context, update: (MeetingPlan) -> Unit) {
    val activity = LocalActivity.current ?: return
    val context = remember(activity, localized) {
        ContextThemeWrapper(activity, android.R.style.Theme_DeviceDefault_DayNight).apply {
            applyOverrideConfiguration(localized.resources.configuration)
        }
    }
    for (start in listOf(true, false)) {
        val seconds = if (start) plan.start else plan.end
        val time = Instant.ofEpochSecond(seconds).atZone(ZoneId.systemDefault())
        val date = Date(seconds * 1000)
        fun set(value: Long) {
            update(if (start) plan.copy(start = value, end = plan.end + (value - seconds)) else plan.copy(end = value))
        }
        Text(stringResource(if (start) R.string.start else R.string.end))
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            OutlinedButton(onClick = {
                DatePickerDialog(context, { _, year, month, day ->
                    set(time.with(java.time.LocalDate.of(year, month + 1, day)).toEpochSecond())
                }, time.year, time.monthValue - 1, time.dayOfMonth).show()
            }) { Text(DateFormat.getMediumDateFormat(context).format(date)) }
            OutlinedButton(onClick = {
                TimePickerDialog(context, { _, hour, minute ->
                    set(time.withHour(hour).withMinute(minute).toEpochSecond())
                }, time.hour, time.minute, DateFormat.is24HourFormat(context)).show()
            }) { Text(DateFormat.getTimeFormat(context).format(date)) }
        }
    }
}

@Composable
private fun repeatName(repeat: Repeat, start: Long, localized: Context): String = when (repeat) {
    Repeat.ONCE -> stringResource(R.string.once)
    Repeat.DAILY -> stringResource(R.string.daily)
    Repeat.WEEKDAYS -> stringResource(R.string.weekdays)
    Repeat.WEEKLY -> {
        val day = Instant.ofEpochSecond(start).atZone(ZoneId.systemDefault()).dayOfWeek
        stringResource(R.string.weekly, day.getDisplayName(TextStyle.FULL, localized.resources.configuration.locales[0]))
    }
    Repeat.MONTHLY -> stringResource(R.string.monthly)
    Repeat.KEPT -> stringResource(R.string.kept)
}

@Composable
private fun <T> Pick(label: String, selected: T, options: List<T>, name: @Composable (T) -> String, choose: (T) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Column {
        Text(label, style = MaterialTheme.typography.labelLarge)
        if (options.size == 1) Text(name(selected))
        else OutlinedButton(onClick = { open = true }) { Text(name(selected)) }
        DropdownMenu(open, onDismissRequest = { open = false }) {
            for (option in options) DropdownMenuItem(text = { Text(name(option)) }, onClick = {
                choose(option)
                open = false
            })
        }
    }
}
