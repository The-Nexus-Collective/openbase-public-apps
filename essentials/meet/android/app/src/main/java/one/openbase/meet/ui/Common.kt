package one.openbase.meet.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import one.openbase.meet.AppModel
import one.openbase.meet.R

/** The small title over a group of rows. */
@Composable
fun SectionTitle(text: String) {
    Text(
        text,
        style = MaterialTheme.typography.labelLarge,
        color = MaterialTheme.colorScheme.primary,
        fontWeight = FontWeight.SemiBold,
        modifier = Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 20.dp, bottom = 4.dp),
    )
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

/** A row that does something when tapped. */
@Composable
fun ActionRow(text: String, leading: @Composable (() -> Unit)? = null, trailing: @Composable (() -> Unit)? = null, onClick: () -> Unit) {
    ListItem(
        headlineContent = { Text(text) },
        leadingContent = leading,
        trailingContent = trailing,
        modifier = Modifier.clickable(onClick = onClick),
    )
}

/** Which workspace a new meeting goes into or a code is looked up in; shown only with several. */
@Composable
fun WorkspacePicker(model: AppModel, chosen: String, onPick: (String) -> Unit) {
    val workspaces = model.workspaces
    if (workspaces.size < 2) return
    Column {
        SectionTitle(stringResource(R.string.workspace))
        for (workspace in workspaces) {
            Row(
                Modifier.fillMaxWidth().selectable(workspace.id == chosen, role = Role.RadioButton) { onPick(workspace.id) }.padding(horizontal = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                RadioButton(selected = workspace.id == chosen, onClick = null, modifier = Modifier.padding(12.dp))
                Text(workspace.name)
            }
        }
    }
}
