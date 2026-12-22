package one.openbase.openteams.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Logout
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Forum
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.RemoveCircleOutline
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.outlined.EmojiEmotions
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import one.openbase.openteams.AppModel
import one.openbase.openteams.R
import one.openbase.openteams.Route
import one.openbase.openteams.Tab
import uniffi.openteams_engine.RowKind
import uniffi.openteams_engine.WorkspaceView

/**
 * The phone's layout, as Slack's app: tabs for Home, DMs, Activity and Search, each with its own
 * stack, and the workspaces in a drawer from the leading edge. A conversation (and its thread)
 * covers the tabs.
 */
@Composable
fun Main(model: AppModel) {
    val drawer = rememberDrawerState(androidx.compose.material3.DrawerValue.Closed)
    val scope = rememberCoroutineScope()
    val top = model.stack.lastOrNull()
    BackHandler(enabled = top != null || model.searchOrigin != null) { model.back() }
    BackHandler(enabled = drawer.isOpen) { scope.launch { drawer.close() } }
    ModalNavigationDrawer(
        drawerState = drawer,
        gesturesEnabled = top == null,
        drawerContent = { WorkspaceDrawer(model) { scope.launch { drawer.close() } } },
    ) {
        when (top) {
            is Route.Conversation -> if (model.thread != null) ConversationScreen(model, thread = true) else ConversationHost(model, top.channel)
            is Route.Listing -> if (model.thread != null) ConversationScreen(model, thread = true) else ListingScreen(model, top.showing)
            Route.Assistant -> AssistantScreen(model)
            null -> Tabs(model) { scope.launch { drawer.open() } }
        }
    }
}

@Composable
private fun ConversationHost(model: AppModel, channel: String) {
    if (model.conversation?.channel == channel) ConversationScreen(model, thread = false)
    else Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background))
}

@Composable
private fun Tabs(model: AppModel, openDrawer: () -> Unit) {
    val rows = model.rows
    val home = rows.filter { it.kind == RowKind.CHANNEL || it.kind == RowKind.PRIVATE }.sumOf { it.mentions.toInt() }
    val direct = rows.filter { (it.kind == RowKind.DIRECT || it.kind == RowKind.GROUP) && !it.muted }.sumOf { maxOf(it.unread, it.mentions).toInt() }
    // The lists draw their own top bars, which take the status bar's inset themselves.
    Scaffold(
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        bottomBar = {
            NavigationBar {
                TabItem(model, Tab.HOME, Icons.Filled.Home, stringResource(R.string.home), home)
                TabItem(model, Tab.DIRECT, Icons.Filled.Forum, stringResource(R.string.dms), direct)
                TabItem(model, Tab.ACTIVITY, Icons.Filled.Notifications, stringResource(R.string.activity), model.activity.unread.toInt())
                TabItem(model, Tab.SEARCH, Icons.Filled.Search, stringResource(R.string.search), 0)
            }
        },
    ) { padding ->
        Box(Modifier.padding(padding)) {
            when (model.tab) {
                Tab.HOME -> HomeList(model, openDrawer)
                Tab.DIRECT -> DirectList(model)
                Tab.ACTIVITY -> ActivityList(model)
                Tab.SEARCH -> SearchScreen(model)
            }
        }
    }
}

@Composable
private fun androidx.compose.foundation.layout.RowScope.TabItem(model: AppModel, tab: Tab, icon: ImageVector, label: String, count: Int) {
    NavigationBarItem(
        selected = model.tab == tab,
        onClick = { model.choose(tab) },
        icon = {
            BadgedBox(badge = { if (count > 0) Badge(containerColor = BadgeRed, contentColor = Color.White) { Text(if (count > 99) "99+" else "$count") } }) {
                Icon(icon, contentDescription = null)
            }
        },
        label = { Text(label) },
    )
}

/** The workspaces, sliding in from the leading edge over everything, as in Slack. */
@Composable
private fun WorkspaceDrawer(model: AppModel, close: () -> Unit) {
    ModalDrawerSheet(drawerShape = RoundedCornerShape(topEnd = 28.dp, bottomEnd = 28.dp)) {
        Text(
            stringResource(R.string.workspaces),
            style = MaterialTheme.typography.headlineSmall,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.padding(start = 20.dp, top = 16.dp, bottom = 12.dp),
        )
        LazyColumn(Modifier.weight(1f).padding(horizontal = 10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            items(model.account.workspaces, key = { it.id }) { w ->
                WorkspaceEntry(w, current = w.id == model.account.current) {
                    if (w.id != model.account.current) model.engine.selectWorkspace(w.id)
                    close()
                }
            }
        }
        HorizontalDivider()
        if (!model.demo) {
            DrawerAction(Icons.Filled.Add, stringResource(R.string.add_workspace)) {
                close()
                model.addWorkspace()
            }
        }
        val status = model.account.status
        val line = status?.let { statusLine(it) }.orEmpty()
        DrawerAction(if (status?.busy == true) Icons.Filled.RemoveCircleOutline else Icons.Outlined.EmojiEmotions, line.ifEmpty { stringResource(R.string.set_status) }) {
            close()
            model.editingStatus = true
        }
        val context = LocalContext.current
        DrawerAction(Icons.Outlined.Notifications, stringResource(R.string.notification_settings)) { openNotificationSettings(context) }
        if (!model.demo) {
            val current = model.account.workspaces.takeIf { it.size > 1 }?.firstOrNull { it.id == model.account.current }
            if (current != null) {
                DrawerAction(Icons.AutoMirrored.Filled.Logout, stringResource(R.string.sign_out_of, current.name), destructive = true) {
                    close()
                    model.engine.signOutOf(current.id)
                }
            }
            DrawerAction(Icons.AutoMirrored.Filled.Logout, stringResource(R.string.sign_out), destructive = true) {
                close()
                model.engine.signOut()
            }
        }
        Spacer(Modifier.height(8.dp))
    }
}

@Composable
private fun WorkspaceEntry(workspace: WorkspaceView, current: Boolean, action: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(if (current) MaterialTheme.colorScheme.onSurface.copy(alpha = 0.06f) else Color.Transparent)
            .clickable(onClick = action)
            .semantics { selected = current }
            .padding(10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Box {
            Box(
                Modifier
                    .then(if (current) Modifier.border(2.dp, MaterialTheme.colorScheme.onSurface, RoundedCornerShape(16.dp)) else Modifier)
                    .padding(3.dp),
            ) { WorkspaceTile(workspace, 48.dp) }
            if (workspace.attention > 0u) CountBadge(workspace.attention.toInt(), Modifier.align(Alignment.TopEnd))
        }
        Text(workspace.name, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
    }
}

@Composable
private fun DrawerAction(icon: ImageVector, title: String, destructive: Boolean = false, action: () -> Unit) {
    val color = if (destructive) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface
    Row(
        Modifier.fillMaxWidth().clickable(onClick = action).padding(horizontal = 20.dp, vertical = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Icon(icon, contentDescription = null, tint = color, modifier = Modifier.size(22.dp))
        Text(title, color = color, style = MaterialTheme.typography.bodyLarge)
    }
}

/** The count of something new, red as everywhere in the apps. */
@Composable
fun CountBadge(count: Int, modifier: Modifier = Modifier) {
    Badge(modifier, containerColor = BadgeRed, contentColor = Color.White) { Text(if (count > 99) "99+" else "$count") }
}
