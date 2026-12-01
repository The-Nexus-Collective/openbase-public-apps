package one.openbase.openteams.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutLinearInEasing
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.filled.Undo
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.DoneAll
import androidx.compose.material.icons.filled.MarkEmailUnread
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlin.math.abs
import kotlinx.coroutines.launch
import one.openbase.openteams.AppModel
import one.openbase.openteams.R
import uniffi.openteams_engine.ConversationView
import uniffi.openteams_engine.MessageView
import uniffi.openteams_engine.RowKind
import uniffi.openteams_engine.RowView

/** An amber deep enough for white words at 4.5:1. */
private val KeepAmber = Color(0xFFB45309)

/**
 * Slack's Catch up: the unread conversations as a stack of cards, each showing what is new in
 * it. Swiping right (or Mark as read) reads it, swiping left (or Keep unread) leaves it for
 * later; the last decision can be undone. The stack is what was unread when it opened, as in
 * Slack: what comes in meanwhile waits for the next round.
 */
@Composable
fun CatchUpScreen(model: AppModel) {
    val stack = remember { CatchUpStack(model) }
    val scope = rememberCoroutineScope()
    val haptics = LocalHapticFeedback.current
    val density = LocalDensity.current
    val threshold = with(density) { 110.dp.toPx() }
    val fling = with(density) { 900.dp.toPx() }
    val offset = remember { Animatable(0f) }
    var width by remember { mutableFloatStateOf(with(density) { 390.dp.toPx() }) }
    var leaving by remember { mutableStateOf(false) }
    var confirmAll by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) { stack.start() }
    DisposableEffect(Unit) { onDispose { stack.finish() } }
    BackHandler { model.catchingUp = false }

    fun decide(read: Boolean) {
        if (stack.current == null || leaving) return
        haptics.performHapticFeedback(HapticFeedbackType.Confirm)
        leaving = true
        scope.launch {
            try {
                offset.animateTo((if (read) 1 else -1) * (width + 200f), tween(200, easing = FastOutLinearInEasing))
                stack.decide(read)
                offset.snapTo(0f)
            } finally {
                leaving = false
            }
        }
    }

    fun undo() {
        if (leaving) return
        val read = stack.undo() ?: return
        haptics.performHapticFeedback(HapticFeedbackType.SegmentTick)
        scope.launch {
            offset.snapTo((if (read) 1 else -1) * (width + 200f))
            offset.animateTo(0f, spring(dampingRatio = 0.8f, stiffness = Spring.StiffnessMediumLow))
        }
    }

    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        Box(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding(), contentAlignment = Alignment.TopCenter) {
            Column(Modifier.widthIn(max = 600.dp).fillMaxSize()) {
                TopBar(stack, close = { model.catchingUp = false }, undo = ::undo, markAll = { confirmAll = true })
                val row = stack.current
                when {
                    row != null -> {
                        val progress = (abs(offset.value) / threshold).coerceAtMost(1f)
                        Box(
                            Modifier
                                .weight(1f)
                                .fillMaxWidth()
                                .padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 12.dp)
                                .onSizeChanged { width = it.width.toFloat() },
                        ) {
                            stack.next?.let { next ->
                                key(next.id) {
                                    // Its lower edge shows below the card in front, as the next one in a pile.
                                    CatchUpCard(
                                        model,
                                        next,
                                        conversation = null,
                                        modifier = Modifier
                                            .graphicsLayer {
                                                val scale = 0.94f + 0.06f * progress
                                                scaleX = scale
                                                scaleY = scale
                                                translationY = (size.height * 0.03f + 10.dp.toPx()) * (1 - progress)
                                            }
                                            .clearAndSetSemantics {},
                                    )
                                }
                            }
                            key(row.id) {
                                val markRead = stringResource(R.string.mark_as_read)
                                val keepUnread = stringResource(R.string.keep_unread)
                                Box(
                                    Modifier
                                        .graphicsLayer {
                                            translationX = offset.value
                                            rotationZ = offset.value / this.density / 22f
                                            transformOrigin = TransformOrigin(0.5f, 1f)
                                        }
                                        .draggable(
                                            rememberDraggableState { delta -> scope.launch { offset.snapTo(offset.value + delta) } },
                                            Orientation.Horizontal,
                                            enabled = !leaving,
                                            onDragStopped = { velocity ->
                                                val x = offset.value
                                                when {
                                                    x > threshold || velocity > fling -> decide(read = true)
                                                    x < -threshold || velocity < -fling -> decide(read = false)
                                                    else -> offset.animateTo(0f, spring(dampingRatio = 0.75f, stiffness = Spring.StiffnessMedium))
                                                }
                                            },
                                        )
                                        .semantics {
                                            customActions = listOf(
                                                CustomAccessibilityAction(markRead) { decide(read = true); true },
                                                CustomAccessibilityAction(keepUnread) { decide(read = false); true },
                                            )
                                        },
                                ) {
                                    CatchUpCard(model, row, model.conversation?.takeIf { it.channel == row.id }, open = { stack.open(row) })
                                    Stamp(markRead, Icons.Filled.Check, HuddleGreen, Modifier.align(Alignment.TopStart).alpha(if (offset.value > 0) progress else 0f))
                                    Stamp(keepUnread, Icons.Filled.MarkEmailUnread, KeepAmber, Modifier.align(Alignment.TopEnd).alpha(if (offset.value < 0) progress else 0f))
                                }
                            }
                        }
                        Buttons(enabled = !leaving, keep = { decide(read = false) }, read = { decide(read = true) })
                    }
                    stack.cards.isNotEmpty() || model.sidebar.loaded -> Done(stack.kept) { model.catchingUp = false }
                }
            }
        }
    }

    if (confirmAll) {
        AlertDialog(
            onDismissRequest = { confirmAll = false },
            title = { Text(stringResource(R.string.mark_all_read)) },
            text = { Text(pluralStringResource(R.plurals.conversations_count, stack.left, stack.left)) },
            confirmButton = { TextButton(onClick = { confirmAll = false; stack.markAll() }) { Text(stringResource(R.string.mark_all_read)) } },
            dismissButton = { TextButton(onClick = { confirmAll = false }) { Text(stringResource(R.string.cancel)) } },
        )
    }
}

/**
 * What Catch up decided. The last decision is sent only once the next one is made (or the stack
 * closes), so Undo can take it back.
 */
private class CatchUpStack(private val model: AppModel) {
    private class Decision(val row: RowView, val read: Boolean)

    val cards: List<RowView> = model.rows.filter { !it.muted && (it.unread > 0u || it.mentions > 0u) }.let { unread ->
        // What is meant for the person first, as Slack does: direct messages and mentions.
        unread.filter { it.addressed } + unread.filterNot { it.addressed }
    }
    private var index by mutableIntStateOf(0)
    private var last by mutableStateOf<Decision?>(null)
    var kept by mutableIntStateOf(0); private set
    /** The conversation open before, opened again (still unread where it was) on the way out. */
    private var before: String? = null
    /** The person went on into a conversation: it is the one open after. */
    private var opened = false

    val current: RowView? get() = cards.getOrNull(index)
    val next: RowView? get() = cards.getOrNull(index + 1)
    val left: Int get() = cards.size - index
    val canUndo: Boolean get() = last != null

    fun start() {
        before = model.conversation?.channel
        current?.let { model.engine.peek(it.id) }
    }

    fun decide(read: Boolean) {
        val row = current ?: return
        commit()
        last = Decision(row, read)
        if (!read) kept++
        index++
        current?.let { model.engine.peek(it.id) }
    }

    /** Takes the last decision back; says whether it was to read. */
    fun undo(): Boolean? {
        val decision = last ?: return null
        last = null
        if (!decision.read) kept--
        index--
        model.engine.peek(decision.row.id)
        return decision.read
    }

    fun markAll() {
        commit()
        for (row in cards.drop(index)) model.engine.markRead(row.id)
        index = cards.size
    }

    /** Opens the whole conversation to answer in it; it is read there as anywhere else. */
    fun open(row: RowView) {
        opened = true
        model.catchingUp = false
        model.engine.open(row.id)
        model.follow(row.id)
    }

    /**
     * However the stack goes away: what was decided is sent, and the conversation open before
     * is open again, without reading what came in it meanwhile.
     */
    fun finish() {
        commit()
        val before = before
        if (!opened && before != null && before != model.conversation?.channel) model.engine.peek(before)
    }

    /** Sends the decision Undo could still take back. */
    private fun commit() {
        last?.let { if (it.read) model.engine.markRead(it.row.id) }
        last = null
    }
}

/** Meant for the person: a direct message or a mention. */
private val RowView.addressed: Boolean get() = mentions > 0u || kind == RowKind.DIRECT || kind == RowKind.GROUP

@Composable
private fun TopBar(stack: CatchUpStack, close: () -> Unit, undo: () -> Unit, markAll: () -> Unit) {
    var menu by remember { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        IconButton(onClick = close) { Icon(Icons.Filled.Close, contentDescription = stringResource(R.string.close)) }
        Column(Modifier.weight(1f).semantics(mergeDescendants = true) {}, horizontalAlignment = Alignment.CenterHorizontally) {
            Text(stringResource(R.string.catch_up), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
            if (stack.current != null) {
                Text(pluralStringResource(R.plurals.left, stack.left, stack.left), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        IconButton(onClick = undo, enabled = stack.canUndo, modifier = Modifier.alpha(if (stack.canUndo) 1f else 0f)) {
            Icon(Icons.AutoMirrored.Filled.Undo, contentDescription = stringResource(R.string.undo))
        }
        Box {
            IconButton(onClick = { menu = true }, enabled = stack.current != null, modifier = Modifier.alpha(if (stack.current != null) 1f else 0f)) {
                Icon(Icons.Filled.MoreVert, contentDescription = stringResource(R.string.more))
            }
            DropdownMenu(menu, onDismissRequest = { menu = false }) {
                DropdownMenuItem(
                    text = { Text(stringResource(R.string.mark_all_read)) },
                    leadingIcon = { Icon(Icons.Filled.DoneAll, null) },
                    onClick = { menu = false; markAll() },
                )
            }
        }
    }
}

@Composable
private fun Stamp(text: String, icon: ImageVector, tint: Color, modifier: Modifier) {
    Row(
        modifier.padding(14.dp).background(tint, RoundedCornerShape(50)).padding(horizontal = 12.dp, vertical = 7.dp).clearAndSetSemantics {},
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Icon(icon, contentDescription = null, tint = Color.White, modifier = Modifier.size(16.dp))
        Text(text, color = Color.White, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold)
    }
}

@Composable
private fun Buttons(enabled: Boolean, keep: () -> Unit, read: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 6.dp, bottom = 10.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        OutlinedButton(onClick = keep, enabled = enabled, modifier = Modifier.weight(1f).height(52.dp)) {
            Icon(Icons.Filled.MarkEmailUnread, contentDescription = null, modifier = Modifier.size(18.dp))
            Spacer(Modifier.size(8.dp))
            Text(stringResource(R.string.keep_unread), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Button(onClick = read, enabled = enabled, modifier = Modifier.weight(1f).height(52.dp)) {
            Icon(Icons.Filled.Check, contentDescription = null, modifier = Modifier.size(18.dp))
            Spacer(Modifier.size(8.dp))
            Text(stringResource(R.string.mark_as_read), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

@Composable
private fun Done(kept: Int, close: () -> Unit) {
    Column(Modifier.fillMaxSize().padding(horizontal = 24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Spacer(Modifier.weight(1f))
        Icon(Icons.Filled.CheckCircle, contentDescription = null, tint = PresenceGreen, modifier = Modifier.size(64.dp))
        Spacer(Modifier.height(14.dp))
        Text(stringResource(R.string.all_caught_up), style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
        Spacer(Modifier.height(8.dp))
        Text(
            if (kept > 0) pluralStringResource(R.plurals.stay_unread, kept, kept) else stringResource(R.string.nothing_new_to_read),
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center,
        )
        Spacer(Modifier.weight(1f))
        Button(onClick = close, modifier = Modifier.fillMaxWidth().height(52.dp)) { Text(stringResource(R.string.done)) }
        Spacer(Modifier.height(10.dp))
    }
}

/** One conversation of the stack: what it is and its new messages, the way the conversation draws them. A tap opens it. */
@Composable
private fun CatchUpCard(model: AppModel, row: RowView, conversation: ConversationView?, modifier: Modifier = Modifier, open: () -> Unit = {}) {
    val shape = RoundedCornerShape(22.dp)
    Column(
        modifier
            .fillMaxSize()
            .shadow(10.dp, shape)
            .clip(shape)
            .background(MaterialTheme.colorScheme.surfaceContainerLow)
            .border(1.dp, MaterialTheme.colorScheme.outlineVariant, shape)
            .clickable(onClickLabel = stringResource(R.string.open), onClick = open),
    ) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Box(Modifier.size(34.dp), contentAlignment = Alignment.Center) { RowIcon(row, 32.dp) }
            Column(Modifier.weight(1f)) {
                Text(row.title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                val new = if (row.mentions > 0u) pluralStringResource(R.plurals.new_mentions, row.mentions.toInt(), row.mentions.toInt())
                else maxOf(row.unread.toInt(), 1).let { pluralStringResource(R.plurals.new_messages, it, it) }
                Text(
                    if (row.`when`.isEmpty()) new else "$new · ${row.`when`}",
                    style = MaterialTheme.typography.bodyMedium,
                    color = if (row.mentions > 0u) BadgeRed else MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, contentDescription = null, tint = MaterialTheme.colorScheme.outline)
        }
        HorizontalDivider()
        if (conversation != null && (conversation.fresh || conversation.messages.isNotEmpty())) {
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(vertical = 8.dp)) {
                Box {
                    Column { for (message in newMessages(conversation, row)) key(message.key) { MessageRow(model, message, thread = false) } }
                    // Reading only: what a message offers (threads, files, reactions) is a tap away in the
                    // conversation. Taps and drags go past the messages to the card and its scrolling.
                    Box(Modifier.matchParentSize().pointerInput(Unit) { awaitPointerEventScope { while (true) awaitPointerEvent() } })
                }
            }
        } else {
            SkeletonRows()
        }
    }
}

/**
 * The messages below the line of the unread, or, before the conversation knows where the person
 * left off, as many of the newest as are unread. The first starts a group again.
 */
private fun newMessages(conversation: ConversationView, row: RowView): List<MessageView> {
    val all = conversation.messages
    val start = all.indexOfLast { it.unreadAbove }.takeIf { it >= 0 } ?: maxOf(0, all.size - maxOf(row.unread.toInt(), 1))
    return all.drop(start).mapIndexed { i, message ->
        if (i == 0) message.copy(unreadAbove = false, compact = false, day = null) else message.copy(unreadAbove = false)
    }
}
