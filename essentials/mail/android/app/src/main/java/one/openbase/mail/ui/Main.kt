package one.openbase.mail.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Email
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.PermanentDrawerSheet
import androidx.compose.material3.PermanentNavigationDrawer
import androidx.compose.material3.Text
import androidx.compose.material3.VerticalDivider
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import one.openbase.mail.AppModel
import one.openbase.mail.R
import uniffi.openmail_engine.ReadingPane

/**
 * Mailboxes, the list and the mail. On a phone the mailboxes are a drawer and the mail covers the
 * list; on a tablet the list and the mail stand side by side (or the list takes the width, as the
 * person chose), with the mailboxes always beside them on a wide one, as on the iPad.
 */
@Composable
fun Main(model: AppModel) {
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val wide = maxWidth >= 840.dp
        val twoPane = maxWidth >= 600.dp && model.settings.readingPane == ReadingPane.SPLIT
        if (wide) {
            PermanentNavigationDrawer(drawerContent = {
                PermanentDrawerSheet(Modifier.width(300.dp)) { Mailboxes(model, onPicked = {}) }
            }) {
                Panes(model, twoPane, menu = null)
            }
        } else {
            val drawer = rememberDrawerState(DrawerValue.Closed)
            val scope = rememberCoroutineScope()
            BackHandler(drawer.isOpen) { scope.launch { drawer.close() } }
            ModalNavigationDrawer(
                drawerState = drawer,
                gesturesEnabled = drawer.isOpen || model.selected == null || twoPane,
                drawerContent = { ModalDrawerSheet(Modifier.width(320.dp)) { Mailboxes(model, onPicked = { scope.launch { drawer.close() } }) } },
            ) {
                Panes(model, twoPane, menu = { scope.launch { drawer.open() } })
            }
        }
    }
}

@Composable
private fun Panes(model: AppModel, twoPane: Boolean, menu: (() -> Unit)?) {
    if (twoPane) {
        Row(Modifier.fillMaxSize()) {
            Box(Modifier.width(380.dp).fillMaxHeight()) { MailList(model, menu) }
            VerticalDivider()
            Box(Modifier.weight(1f).fillMaxHeight()) {
                if (model.selected != null) Reader(model, back = null) else NoMailSelected()
            }
        }
    } else {
        val open = model.selected != null
        BackHandler(open) { model.select(null) }
        // The list stays composed under the mail, so it keeps where it was scrolled to.
        Box(Modifier.fillMaxSize()) {
            MailList(model, menu)
            if (open) Reader(model, back = { model.select(null) })
        }
    }
}

@Composable
private fun NoMailSelected() {
    Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = androidx.compose.foundation.layout.Arrangement.Center) {
        Icon(Icons.Outlined.Email, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(48.dp))
        Spacer(Modifier.height(12.dp))
        Text(stringResource(R.string.no_mail_selected), style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}
