package one.openbase.calendar.ui

import androidx.compose.foundation.clickable
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.Alignment
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.foundation.layout.Spacer
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import one.openbase.calendar.R

/**
 * A row that shows its value and offers the others in a menu, as a picker in a form: the value at
 * the end of the row, or under the label when it is stacked, as in settings.
 */
@Composable
fun <T> PickerRow(
    label: String,
    value: T,
    options: List<Pair<T, String>>,
    enabled: Boolean = true,
    stacked: Boolean = false,
    leading: (@Composable () -> Unit)? = null,
    onPick: (T) -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    val shown = options.firstOrNull { it.first == value }?.second.orEmpty()
    Box {
        val valueText: @Composable () -> Unit = { Text(shown, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis) }
        ListItem(
            headlineContent = { Text(label) },
            supportingContent = if (stacked) valueText else null,
            leadingContent = leading,
            trailingContent = if (stacked) null else valueText,
            modifier = Modifier.clickableRow(enabled) { open = true },
        )
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            for ((option, text) in options) {
                DropdownMenuItem(
                    text = { Text(text) },
                    leadingIcon = { if (option == value) Icon(Icons.Filled.Check, contentDescription = null) else Box(Modifier.size(24.dp)) },
                    onClick = {
                        open = false
                        onPick(option)
                    },
                )
            }
        }
    }
}

@Composable
fun SwitchRow(
    label: String,
    checked: Boolean,
    enabled: Boolean = true,
    supporting: String? = null,
    tint: Color? = null,
    leading: (@Composable () -> Unit)? = null,
    onChange: (Boolean) -> Unit,
) {
    ListItem(
        headlineContent = { Text(label) },
        supportingContent = supporting?.let { { Text(it) } },
        leadingContent = leading,
        trailingContent = {
            Switch(
                checked = checked,
                onCheckedChange = onChange,
                enabled = enabled,
                colors = if (tint != null) SwitchDefaults.colors(checkedTrackColor = tint) else SwitchDefaults.colors(),
            )
        },
        modifier = Modifier.clickableRow(enabled) { onChange(!checked) },
    )
}

/** A row's leading icon, in the colour of supporting content. */
@Composable
fun RowIcon(icon: ImageVector) = Icon(icon, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant)

/** Holds the place of a row's leading icon, so the row lines up under one that has one. */
@Composable
fun NoRowIcon() = Spacer(Modifier.size(24.dp))

/** The small title over a group of rows. */
@Composable
fun SectionTitle(text: String, modifier: Modifier = Modifier, trailing: @Composable (() -> Unit)? = null) {
    Row(modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 20.dp, bottom = 4.dp)) {
        Text(text, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
        trailing?.invoke()
    }
}

/** A line of explanation under a group of rows. */
@Composable
fun SectionNote(text: String) {
    Text(
        text,
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp),
    )
}

fun Modifier.clickableRow(enabled: Boolean = true, onClick: () -> Unit): Modifier = clickable(enabled = enabled, onClick = onClick)

/** A person's initials in a circle, for their account. */
@Composable
fun Initials(name: String, description: String, size: Dp = 32.dp) {
    val letters = name.split(' ', '.', '@').filter { it.isNotBlank() }.take(2).joinToString("") { it.take(1).uppercase() }
    Box(
        Modifier.size(size).background(MaterialTheme.colorScheme.primaryContainer, CircleShape).semantics { contentDescription = description },
        contentAlignment = Alignment.Center,
    ) {
        Text(letters, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onPrimaryContainer)
    }
}

/**
 * How wide the widest of the labels draws on one line: a column of times sized by it fits them in
 * the person's language, clock and font size.
 */
@Composable
fun widestText(labels: List<String>, style: TextStyle): Dp {
    val measurer = rememberTextMeasurer()
    val widest = remember(labels, style, measurer) { labels.maxOf { measurer.measure(it, style, maxLines = 1).size.width } }
    return with(LocalDensity.current) { widest.toDp() + 1.dp }
}

/**
 * A question with several answers, each a button of its own, and Cancel: which occurrences of a
 * series a change or a deletion is for.
 */
@Composable
fun ChoiceDialog(title: String, message: String?, choices: List<Pair<String, () -> Unit>>, destructive: Boolean, onDismiss: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = {
            Column {
                if (message != null) Text(message, modifier = Modifier.padding(bottom = 8.dp))
                for ((text, action) in choices) {
                    TextButton(
                        onClick = {
                            onDismiss()
                            action()
                        },
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text(text, color = if (destructive) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary)
                    }
                }
            }
        },
        confirmButton = {},
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.cancel)) } },
    )
}

/** A screen over the app with a bar: Cancel on the left, the title, and one action. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FullScreen(
    title: String,
    onDismiss: () -> Unit,
    dismissible: Boolean = true,
    action: (@Composable () -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false, dismissOnBackPress = dismissible, dismissOnClickOutside = false, decorFitsSystemWindows = false),
    ) {
        Scaffold(
            topBar = {
                TopAppBar(
                    title = { Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                    navigationIcon = {
                        IconButton(onClick = onDismiss) { Icon(Icons.Filled.Close, contentDescription = stringResource(R.string.cancel)) }
                    },
                    actions = { action?.invoke() },
                )
            },
            modifier = Modifier.fillMaxSize(),
        ) { padding ->
            Column(Modifier.fillMaxSize().padding(padding), content = content)
        }
    }
}
