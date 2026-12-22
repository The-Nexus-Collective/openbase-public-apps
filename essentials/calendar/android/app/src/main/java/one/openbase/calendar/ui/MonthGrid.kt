package one.openbase.calendar.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material.icons.filled.ChevronLeft
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import java.time.LocalDate
import java.time.format.TextStyle
import one.openbase.calendar.AppModel
import one.openbase.calendar.Days
import one.openbase.calendar.R
import one.openbase.calendar.Texts

@Composable
internal fun DayPicker(model: AppModel, onDismiss: () -> Unit) {
    val texts = Texts(LocalContext.current)
    var month by remember { mutableStateOf(model.day) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(R.string.go_to_date)) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                MonthGrid(model, month, model.day, texts, onMonth = { month = it }, onDay = { model.go(it); onDismiss() }, showEvents = false)
            }
        },
        confirmButton = { TextButton(onClick = { model.go(Days.today()); onDismiss() }) { Text(stringResource(R.string.today)) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.cancel)) } },
    )
}

@Composable
internal fun MonthGrid(
    model: AppModel, month: LocalDate, selected: LocalDate, texts: Texts,
    onMonth: (LocalDate) -> Unit, onDay: (LocalDate) -> Unit, showEvents: Boolean = true,
) {
    var pickingYear by remember { mutableStateOf(false) }
    if (pickingYear) {
        val years = 1900..2100
        val list = rememberLazyListState(initialFirstVisibleItemIndex = (month.year - years.first - 2).coerceIn(0, years.last - years.first))
        AlertDialog(
            onDismissRequest = { pickingYear = false },
            title = { Text(texts.format.monthYear(month)) },
            text = {
                LazyColumn(Modifier.height(288.dp), state = list) {
                    items(years.last - years.first + 1) { index ->
                        val date = month.withYear(years.first + index)
                        TextButton(onClick = { pickingYear = false; onMonth(date) }, modifier = Modifier.fillMaxWidth()) {
                            Text(texts.format.pattern("y", date))
                        }
                    }
                }
            },
            confirmButton = { TextButton(onClick = { pickingYear = false }) { Text(stringResource(R.string.cancel)) } },
        )
    }
    val first = Days.week(month.withDayOfMonth(1), model.prefs.weekStart)
    Column {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
            IconButton(onClick = { onMonth(month.minusMonths(1)) }) {
                Icon(Icons.Filled.ChevronLeft, texts.format.monthYear(month.minusMonths(1)))
            }
            TextButton(onClick = { pickingYear = true }, modifier = Modifier.weight(1f)) {
                Text(texts.format.monthYear(month), style = MaterialTheme.typography.titleMedium)
                Icon(Icons.Filled.ArrowDropDown, contentDescription = null)
            }
            IconButton(onClick = { onMonth(month.plusMonths(1)) }) {
                Icon(Icons.Filled.ChevronRight, texts.format.monthYear(month.plusMonths(1)))
            }
        }
        Row(Modifier.fillMaxWidth()) {
            for (day in first) Box(Modifier.weight(1f), contentAlignment = Alignment.Center) {
                Text(day.dayOfWeek.getDisplayName(TextStyle.NARROW_STANDALONE, texts.format.locale), style = MaterialTheme.typography.labelMedium)
            }
        }
        for (week in 0L..5L) {
            Row(Modifier.fillMaxWidth()) {
                for (day in first) {
                    val date = day.plusWeeks(week)
                    val rows = if (showEvents) model.rows(date) else emptyList()
                    val label = (listOf(texts.format.full(date)) + rows.map { it.title }).joinToString(", ")
                    Column(
                        Modifier.weight(1f).height(44.dp).clickable { onDay(date) }.semantics { contentDescription = label }
                            .alpha(if (date.month == month.month) 1f else 0.5f),
                        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center,
                    ) {
                        Box(Modifier.size(30.dp).background(if (date == selected) MaterialTheme.colorScheme.primaryContainer else Color.Transparent, CircleShape), contentAlignment = Alignment.Center) {
                            Text(texts.format.pattern("d", date), style = MaterialTheme.typography.bodyMedium)
                        }
                        if (showEvents) Row(Modifier.height(6.dp), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                            for (row in rows.take(3)) Box(Modifier.size(5.dp).background(hex(row.color), CircleShape))
                        }
                    }
                }
            }
        }
    }
}
