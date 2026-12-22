package one.openbase.mail.ui

import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Bed
import androidx.compose.material.icons.filled.ConfirmationNumber
import androidx.compose.material.icons.filled.DirectionsBoat
import androidx.compose.material.icons.filled.DirectionsBus
import androidx.compose.material.icons.filled.DirectionsCar
import androidx.compose.material.icons.filled.Flight
import androidx.compose.material.icons.filled.Restaurant
import androidx.compose.material.icons.filled.Train
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.EventAvailable
import androidx.compose.material.icons.outlined.ExpandLess
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.Group
import androidx.compose.material.icons.outlined.Numbers
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material.icons.outlined.Place
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import one.openbase.mail.AppModel
import one.openbase.mail.R
import uniffi.openmail_engine.BookingGroupView
import uniffi.openmail_engine.BookingKind
import uniffi.openmail_engine.BookingLegView
import uniffi.openmail_engine.BookingPlaceView
import uniffi.openmail_engine.BookingsView

/**
 * Trips, stays and reservations the open mail confirms, as the web reader shows them: the main
 * journey on top (route, times, facts, its legs), the others folded in below, each ready for
 * the calendar.
 */
@Composable
fun BookingCard(model: AppModel, bookings: BookingsView) {
    if (bookings.hidden) {
        TextButton(onClick = { model.engine.hideBookings(false) }) {
            Icon(Icons.Outlined.Visibility, null, Modifier.size(18.dp))
            Spacer(Modifier.width(6.dp))
            Text(stringResource(R.string.show_recognised_booking))
        }
        return
    }
    val main = bookings.groups.firstOrNull() ?: return
    Column(
        Modifier.fillMaxWidth().border(1.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(12.dp)).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        GroupHeader(main)
        GroupBody(main.legs)
        Row(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
            CalendarButton(model, if (bookings.groups.size > 1) bookings.groups.flatMap { it.legs } else main.legs, bookings, small = false)
            bookings.manageUrl?.let { url ->
                OutlinedButton(onClick = { model.browse(Uri.parse(url)) }) { Text(stringResource(R.string.manage_booking)) }
            }
        }
        for (group in bookings.groups.drop(1)) {
            HorizontalDivider()
            Folded(model, group, bookings)
        }
        HorizontalDivider()
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                stringResource(if (model.demo) R.string.sample_booking else if (bookings.ai) R.string.recognised_with_ai_from_this_email else R.string.based_on_this_email),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.weight(1f),
            )
            TextButton(onClick = { model.engine.hideBookings(true) }) {
                Icon(Icons.Outlined.VisibilityOff, null, Modifier.size(16.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.width(4.dp))
                Text(stringResource(R.string.not_correct), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

@Composable
private fun Folded(model: AppModel, group: BookingGroupView, bookings: BookingsView) {
    var open by remember(group.legs.firstOrNull()?.key) { mutableStateOf(false) }
    val dates = dates
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(Modifier.fillMaxWidth().clickable { open = !open }, verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(group.title, style = MaterialTheme.typography.titleSmall)
                if (group.legs.isNotEmpty()) {
                    Text(span(dates, group.legs.first(), group.legs.last()), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            Icon(if (open) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore, null)
        }
        if (open) {
            GroupBody(group.legs)
            CalendarButton(model, group.legs, bookings, small = true)
        }
    }
}

@Composable
private fun GroupHeader(group: BookingGroupView) {
    val first = group.legs.first()
    val last = group.legs.last()
    val dates = dates
    val stay = if (first.kind == BookingKind.HOTEL) nights(first) else null
    val place = first.kind == BookingKind.HOTEL || first.kind == BookingKind.CAR
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(group.title, style = MaterialTheme.typography.titleMedium)
            if (group.legs.all { it.cancelled }) {
                Text(
                    stringResource(R.string.cancelled),
                    style = MaterialTheme.typography.labelSmall,
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.error,
                    modifier = Modifier.background(MaterialTheme.colorScheme.error.copy(alpha = 0.12f), CircleShape).padding(horizontal = 6.dp, vertical = 2.dp),
                )
            }
        }
        val line = listOfNotNull(if (place) first.place?.city ?: first.from?.city ?: first.from?.name else span(dates, first, last), stay)
        if (line.isNotEmpty()) {
            Text(line.joinToString(" · "), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

/** The route or the stay, the facts and, for a journey with a change, its legs. */
@Composable
private fun GroupBody(legs: List<BookingLegView>) {
    val first = legs.first()
    val dates = dates
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        if (first.kind.leg) Hero(legs)
        else if (first.kind == BookingKind.HOTEL || first.kind == BookingKind.CAR) Stay(first)
        Facts(legs)
        if (legs.size > 1) {
            val carriers = !sameProvider(legs)
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                for (leg in legs) {
                    Row(verticalAlignment = Alignment.Top) {
                        Icon(leg.kind.icon, null, Modifier.padding(top = 2.dp).size(14.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                        Spacer(Modifier.width(8.dp))
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                            val operated = listOfNotNull(if (carriers) leg.provider else null, leg.number).joinToString(" ")
                            val route = "${leg.from?.code ?: leg.from?.name.orEmpty()} → ${leg.to?.code ?: leg.to?.name.orEmpty()}"
                            Text(if (operated.isEmpty()) route else "$route · $operated", style = MaterialTheme.typography.bodyMedium)
                            Text(span(dates, leg, leg), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                        leg.seat?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                    }
                }
            }
        }
    }
}

@Composable
private fun Hero(legs: List<BookingLegView>) {
    val first = legs.first()
    val last = legs.last()
    val dates = dates
    val stops = legs.dropLast(1).mapNotNull { it.to?.code ?: it.to?.city ?: it.to?.name }
    val via = if (stops.isEmpty()) {
        if (first.kind == BookingKind.FLIGHT) stringResource(R.string.nonstop) else null
    } else {
        "${pluralStringResource(R.plurals.stops, stops.size, stops.size)} · ${stops.joinToString(", ")}"
    }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Endpoint(first.from, dates.clock(first.startLocal, first.start), Alignment.Start)
        Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Icon(first.kind.icon, null, tint = MaterialTheme.colorScheme.primary)
            last.end?.takeIf { it > first.start }?.let { Text(dates.length(it - first.start), style = MaterialTheme.typography.bodySmall) }
            via?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center) }
        }
        Endpoint(last.to, last.end?.let { dates.clock(last.endLocal, it) }.orEmpty(), Alignment.End)
    }
}

@Composable
private fun Endpoint(place: BookingPlaceView?, time: String, alignment: Alignment.Horizontal) {
    val name = place?.city ?: place?.name.orEmpty()
    Column(horizontalAlignment = alignment, verticalArrangement = Arrangement.spacedBy(1.dp)) {
        Text(place?.code ?: name, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)
        Text(if (place?.code != null) "$time · $name" else time, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun Stay(item: BookingLegView) {
    val car = item.kind == BookingKind.CAR
    Row(verticalAlignment = Alignment.CenterVertically) {
        Side(stringResource(if (car) R.string.pick_up else R.string.check_in), item, item.startLocal, item.start, Alignment.Start)
        Box(Modifier.weight(1f), contentAlignment = Alignment.Center) { Icon(item.kind.icon, null, tint = MaterialTheme.colorScheme.primary) }
        item.end?.let { Side(stringResource(if (car) R.string.drop_off else R.string.check_out), item, item.endLocal, it, Alignment.End) }
    }
}

@Composable
private fun Side(label: String, item: BookingLegView, local: String?, instant: Long, alignment: Alignment.Horizontal) {
    val dates = dates
    Column(horizontalAlignment = alignment, verticalArrangement = Arrangement.spacedBy(1.dp)) {
        Text(label, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(dates.day(local, instant), style = MaterialTheme.typography.titleMedium)
        if (!item.allDay) Text(dates.clock(local, instant), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

private data class Fact(val label: String, val value: String, val icon: ImageVector)

@Composable
private fun Facts(legs: List<BookingLegView>) {
    val first = legs.first()
    val numbers = legs.mapNotNull { it.number }.distinct()
    val seats = legs.mapNotNull { it.seat }.distinct()
    val kind = first.kind.label
    val facts = buildList {
        first.confirmation?.let { add(Fact(stringResource(R.string.confirmation), it, Icons.Outlined.Numbers)) }
        // Legs flown by different carriers name theirs on each leg; one name here would be wrong.
        if (sameProvider(legs) && (first.provider != null || numbers.isNotEmpty())) {
            add(Fact(first.provider ?: kind, if (numbers.isEmpty()) kind else numbers.joinToString(" · "), first.kind.icon))
        }
        if (!first.kind.leg) first.place?.address?.let { add(Fact(stringResource(R.string.address), it, Icons.Outlined.Place)) }
        if (first.kind == BookingKind.CAR) {
            first.from?.let { add(Fact(stringResource(R.string.pick_up), it.name, Icons.Outlined.Place)) }
            first.to?.takeIf { it.name != first.from?.name }?.let { add(Fact(stringResource(R.string.drop_off), it.name, Icons.Outlined.Place)) }
        }
        if (seats.isNotEmpty()) add(Fact(stringResource(R.string.seat), seats.joinToString(", "), Icons.Outlined.Person))
        if (first.travellers.isNotEmpty()) add(Fact(stringResource(R.string.travellers), first.travellers.joinToString(", "), Icons.Outlined.Group))
    }
    if (facts.isEmpty()) return
    SelectionContainer {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            for (pair in facts.chunked(2)) {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    for (fact in pair) {
                        Row(Modifier.weight(1f)) {
                            Icon(fact.icon, null, Modifier.padding(top = 2.dp).size(14.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                            Spacer(Modifier.width(6.dp))
                            Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
                                Text(fact.label, style = MaterialTheme.typography.labelMedium)
                                Text(fact.value, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                    }
                    if (pair.size == 1) Spacer(Modifier.weight(1f))
                }
            }
        }
    }
}

@Composable
private fun CalendarButton(model: AppModel, legs: List<BookingLegView>, bookings: BookingsView, small: Boolean) {
    if (!bookings.calendar) return
    val add = { model.engine.addBookings(legs.filter { !it.inCalendar }.map { it.key }) }
    val remove = { model.engine.removeBookings(legs.filter { it.inCalendar }.map { it.key }) }
    val enabled = !bookings.busy
    when {
        legs.all { it.cancelled } -> if (legs.any { it.inCalendar }) {
            OutlinedButton(onClick = remove, enabled = enabled) { Labelled(Icons.Outlined.Delete, R.string.remove_from_calendar) }
        }
        legs.all { it.inCalendar } -> Box {
            var menu by remember { mutableStateOf(false) }
            OutlinedButton(onClick = { menu = true }, enabled = enabled) { Labelled(Icons.Outlined.Check, R.string.in_calendar) }
            DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                DropdownMenuItem(
                    text = { Text(stringResource(R.string.remove_from_calendar), color = MaterialTheme.colorScheme.error) },
                    leadingIcon = { Icon(Icons.Outlined.Delete, null, tint = MaterialTheme.colorScheme.error) },
                    onClick = { menu = false; remove() },
                )
            }
        }
        small -> OutlinedButton(onClick = add, enabled = enabled) { Labelled(Icons.Outlined.EventAvailable, R.string.add_to_calendar) }
        else -> Button(onClick = add, enabled = enabled) {
            Labelled(Icons.Outlined.EventAvailable, R.string.add_to_calendar)
        }
    }
}

@Composable
private fun Labelled(icon: ImageVector, label: Int) {
    Icon(icon, null, Modifier.size(18.dp))
    Spacer(Modifier.width(6.dp))
    Text(stringResource(label))
}

private val BookingKind.leg: Boolean
    get() = this == BookingKind.FLIGHT || this == BookingKind.TRAIN || this == BookingKind.BUS || this == BookingKind.BOAT

val BookingKind.icon: ImageVector
    get() = when (this) {
        BookingKind.FLIGHT -> Icons.Filled.Flight
        BookingKind.TRAIN -> Icons.Filled.Train
        BookingKind.BUS -> Icons.Filled.DirectionsBus
        BookingKind.BOAT -> Icons.Filled.DirectionsBoat
        BookingKind.HOTEL -> Icons.Filled.Bed
        BookingKind.CAR -> Icons.Filled.DirectionsCar
        BookingKind.RESTAURANT -> Icons.Filled.Restaurant
        BookingKind.EVENT -> Icons.Filled.ConfirmationNumber
    }

private val BookingKind.label: String
    @Composable get() = stringResource(
        when (this) {
            BookingKind.FLIGHT -> R.string.flight
            BookingKind.TRAIN -> R.string.train
            BookingKind.BUS -> R.string.bus
            BookingKind.BOAT -> R.string.ferry
            BookingKind.HOTEL -> R.string.hotel
            BookingKind.CAR -> R.string.rental_car
            BookingKind.RESTAURANT -> R.string.table_reservation
            BookingKind.EVENT -> R.string.ticket
        },
    )

private fun sameProvider(legs: List<BookingLegView>): Boolean = legs.map { it.provider }.toSet().size <= 1

private fun span(dates: Dates, first: BookingLegView, last: BookingLegView): String {
    if (first.allDay) {
        val from = dates.day(first.startLocal, first.start)
        val to = dates.day(last.endLocal ?: last.startLocal, last.end ?: last.start)
        return if (from == to) from else "$from – $to"
    }
    val startDay = dates.day(first.startLocal, first.start)
    val from = "$startDay · ${dates.clock(first.startLocal, first.start)}"
    val end = last.end ?: return from
    val endDay = dates.day(last.endLocal, end)
    return "$from – ${if (endDay == startDay) "" else "$endDay · "}${dates.clock(last.endLocal, end)}"
}

@Composable
private fun nights(item: BookingLegView): String? {
    val end = item.end ?: return null
    val n = dates.nights(item.startLocal, item.start, item.endLocal, end).toInt()
    return if (n > 0) pluralStringResource(R.plurals.nights, n, n) else null
}

/** Asks once whether AI may read the mail the person opens in this workspace for bookings; either answer is kept in their settings, where they change it later. */
@Composable
fun AskAiBookings(model: AppModel, workspace: String) {
    Column(
        Modifier.fillMaxWidth().border(1.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(12.dp)).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text(stringResource(R.string.ai_bookings_question), style = MaterialTheme.typography.titleMedium)
        Text(stringResource(if (model.demo) R.string.demo_bookings else R.string.ai_bookings_detail), style = MaterialTheme.typography.bodyMedium)
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Button(onClick = { model.engine.setAiBookings(workspace, true) }) { Text(stringResource(R.string.turn_on)) }
            OutlinedButton(onClick = { model.engine.setAiBookings(workspace, false) }) { Text(stringResource(R.string.not_now)) }
        }
    }
}
