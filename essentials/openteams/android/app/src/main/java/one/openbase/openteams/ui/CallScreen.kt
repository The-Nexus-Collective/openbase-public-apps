package one.openbase.openteams.ui

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.text.format.DateUtils
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.automirrored.filled.VolumeUp
import androidx.compose.material.icons.automirrored.outlined.Chat
import androidx.compose.material.icons.filled.CallEnd
import androidx.compose.material.icons.filled.Cameraswitch
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.FiberManualRecord
import androidx.compose.material.icons.filled.GraphicEq
import androidx.compose.material.icons.filled.Headphones
import androidx.compose.material.icons.filled.Hearing
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.MicOff
import androidx.compose.material.icons.filled.MoreHoriz
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.PanTool
import androidx.compose.material.icons.filled.People
import androidx.compose.material.icons.filled.Phone
import androidx.compose.material.icons.filled.PresentToAll
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material.icons.filled.Videocam
import androidx.compose.material.icons.filled.VideocamOff
import androidx.compose.material.icons.filled.WifiOff
import androidx.compose.material.icons.outlined.ChatBubbleOutline
import androidx.compose.material.icons.outlined.ClosedCaption
import androidx.compose.material.icons.outlined.GridView
import androidx.compose.material.icons.outlined.Link
import androidx.compose.material.icons.outlined.PersonRemove
import androidx.compose.material.icons.outlined.RadioButtonChecked
import androidx.compose.material.icons.outlined.ViewAgenda
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.view.WindowCompat
import kotlinx.coroutines.delay
import one.openbase.openteams.AppModel
import one.openbase.openteams.CallLayout
import one.openbase.openteams.CallModel
import one.openbase.openteams.CallPanel
import one.openbase.openteams.CallService
import one.openbase.openteams.R
import uniffi.openteams_engine.CaptionView
import uniffi.openteams_engine.MeetingPersonView
import uniffi.openteams_engine.MeetingPhase
import uniffi.openteams_engine.MeetingReactionView
import uniffi.openteams_engine.MeetingView
import uniffi.openteams_engine.ParticipantKind
import uniffi.openteams_engine.PersonView
import uniffi.openteams_engine.Recording
import uniffi.openteams_engine.meetingReactions

private val CallBackground = Color(0xFF0F0F0F)
private val TileBackground = Color(0xFF292929)
private val Danger = Color(0xFFE5484D)

private val CallColors = darkColorScheme(
    primary = Color(0xFFF2F2F2),
    onPrimary = Color(0xFF1D1C1D),
    surface = Color(0xFF1C1C1E),
    onSurface = Color(0xFFF2F2F2),
    surfaceContainer = Color(0xFF1C1C1E),
    surfaceContainerLow = Color(0xFF1C1C1E),
    surfaceContainerHigh = Color(0xFF262628),
    surfaceContainerHighest = Color(0xFF2F2F31),
    onSurfaceVariant = Color(0xFFB4B3B6),
    background = CallBackground,
    onBackground = Color(0xFFF2F2F2),
    outlineVariant = Color(0xFF3A3A3C),
)

/** The whole call over the app: before going in, while waiting to be let in, in it, and after. */
@Composable
fun CallScreen(model: AppModel) {
    val call = model.call
    val view = call.view ?: return
    BackHandler { if (call.isIn) call.open = false else call.leave() }
    val host = LocalView.current
    DisposableEffect(host) {
        host.keepScreenOn = true
        val bars = (host.context as? Activity)?.window?.let { WindowCompat.getInsetsController(it, host) }
        val light = bars?.isAppearanceLightStatusBars
        bars?.isAppearanceLightStatusBars = false
        bars?.isAppearanceLightNavigationBars = false
        onDispose {
            host.keepScreenOn = false
            if (light != null) {
                bars.isAppearanceLightStatusBars = light
                bars.isAppearanceLightNavigationBars = light
            }
        }
    }
    MaterialTheme(colorScheme = CallColors) {
        Surface(Modifier.fillMaxSize(), color = CallBackground, contentColor = Color.White) {
            Box(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding()) {
                when (view.phase) {
                    MeetingPhase.PREJOIN -> PrejoinPane(call, view)
                    MeetingPhase.JOINING, MeetingPhase.CONNECTING ->
                        WaitingPane(call, view, stringResource(if (view.huddle) R.string.connecting else R.string.meeting_in_a_moment), null)
                    MeetingPhase.ASKING -> WaitingPane(call, view, stringResource(R.string.someone_lets_you_in), stringResource(R.string.meeting_checking))
                    MeetingPhase.WAITING -> WaitingPane(call, view, stringResource(R.string.in_the_lobby), stringResource(R.string.lobby_detail))
                    MeetingPhase.DECLINED -> DeclinedPane(call)
                    MeetingPhase.LIVE, MeetingPhase.RECONNECTING -> LivePane(call, view)
                    MeetingPhase.ENDED -> EndedPane(call, view)
                }
            }
            when (call.panel) {
                CallPanel.CHAT -> CallChat(call, view)
                CallPanel.PEOPLE -> CallPeople(call, view)
                null -> Unit
            }
        }
    }
}

/** While a call runs and the person reads elsewhere: what it is, the microphone and leaving. */
@Composable
fun CallBar(call: CallModel, view: MeetingView, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val hint = stringResource(if (view.huddle) R.string.opens_huddle else R.string.back_to_meeting)
    Surface(shape = RoundedCornerShape(16.dp), tonalElevation = 4.dp, shadowElevation = 8.dp, modifier = modifier.fillMaxWidth()) {
        Row(Modifier.padding(start = 14.dp, end = 10.dp, top = 8.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(
                Modifier.weight(1f).clickable(onClickLabel = hint) { call.open = true },
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Icon(if (view.huddle) Icons.Filled.Headphones else Icons.Filled.Videocam, contentDescription = null, tint = HuddleGreen)
                Column(Modifier.weight(1f)) {
                    Text(view.title, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(CallService.state(context, view), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
            if (call.isIn) {
                val label = stringResource(if (view.microphone) R.string.mute_microphone else R.string.unmute_microphone)
                SmallRound(if (view.microphone) Icons.Filled.Mic else Icons.Filled.MicOff, label, if (view.microphone) MaterialTheme.colorScheme.surfaceVariant else Danger, if (view.microphone) MaterialTheme.colorScheme.onSurface else Color.White) { call.toggleMicrophone() }
            }
            SmallRound(Icons.Filled.CallEnd, stringResource(R.string.leave), Danger, Color.White) { call.leave() }
        }
    }
}

@Composable
private fun SmallRound(icon: ImageVector, label: String, fill: Color, tint: Color, action: () -> Unit) {
    Box(
        Modifier.size(40.dp).clip(CircleShape).background(fill).clickable(role = Role.Button, onClickLabel = label, onClick = action).semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(20.dp))
    }
}

// Before and after

@Composable
private fun PrejoinPane(call: CallModel, view: MeetingView) {
    Column(Modifier.fillMaxSize().padding(horizontal = 20.dp).padding(bottom = 12.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(18.dp)) {
        Row(Modifier.fillMaxWidth()) {
            IconButton(onClick = { call.leave() }) { Icon(Icons.Filled.Close, contentDescription = stringResource(R.string.cancel)) }
        }
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(view.title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Text(view.workspace, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Box(Modifier.widthIn(max = 420.dp).fillMaxWidth().weight(1f).clip(RoundedCornerShape(20.dp)).background(TileBackground)) {
            if (call.cameraOn && call.cameraLive) {
                VideoTile(call, VideoSource.Own, Modifier.fillMaxSize(), mirrored = call.front)
            } else {
                Column(Modifier.align(Alignment.Center).padding(bottom = 60.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Icon(if (call.cameraOn) Icons.Filled.Videocam else Icons.Filled.VideocamOff, contentDescription = null, modifier = Modifier.size(36.dp))
                    Text(stringResource(if (call.cameraOn) R.string.camera_starting else R.string.camera_off), color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            Row(Modifier.align(Alignment.BottomCenter).padding(bottom = 16.dp), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                RoundButton(if (call.microphone) Icons.Filled.Mic else Icons.Filled.MicOff, stringResource(R.string.microphone), on = call.microphone) { call.microphone = !call.microphone }
                RoundButton(if (call.cameraOn) Icons.Filled.Videocam else Icons.Filled.VideocamOff, stringResource(R.string.camera), on = call.cameraOn) { call.chooseCamera(!call.cameraOn) }
                RoundButton(Icons.Filled.Cameraswitch, stringResource(R.string.switch_camera)) { call.switchCamera() }
            }
        }
        if (view.recording == Recording.ON) RecordingLine(view.transcript)
        Button(onClick = { call.join() }, shape = RoundedCornerShape(14.dp), modifier = Modifier.widthIn(max = 420.dp).fillMaxWidth().height(50.dp)) {
            Text(stringResource(R.string.join_now), style = MaterialTheme.typography.titleMedium)
        }
    }
}

@Composable
private fun CenteredPane(content: @Composable () -> Unit) {
    Column(Modifier.fillMaxSize().padding(32.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(14.dp, Alignment.CenterVertically)) {
        content()
    }
}

@Composable
private fun WaitingPane(call: CallModel, view: MeetingView, title: String, detail: String?) {
    CenteredPane {
        CircularProgressIndicator(color = Color.White)
        Text(title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center)
        if (detail != null) Text(detail, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
        Text(view.title, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.7f))
        OutlinedButton(onClick = { call.leave() }, modifier = Modifier.padding(top = 8.dp)) { Text(stringResource(R.string.cancel)) }
    }
}

@Composable
private fun DeclinedPane(call: CallModel) {
    CenteredPane {
        Icon(Icons.Filled.PanTool, contentDescription = null, modifier = Modifier.size(38.dp))
        Text(stringResource(R.string.not_let_in), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
        Text(stringResource(R.string.ask_again_detail), color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
        Row(Modifier.padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Button(onClick = { call.engine.askMeetingAgain() }) { Text(stringResource(R.string.ask_again)) }
            OutlinedButton(onClick = { call.leave() }) { Text(stringResource(R.string.close)) }
        }
    }
}

@Composable
private fun EndedPane(call: CallModel, view: MeetingView) {
    val context = LocalContext.current
    CenteredPane {
        Icon(Icons.Filled.CallEnd, contentDescription = null, modifier = Modifier.size(40.dp))
        Text(CallService.state(context, view), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center)
        Button(onClick = { call.leave() }) { Text(stringResource(R.string.close)) }
    }
}

// In the call

@Composable
private fun LivePane(call: CallModel, view: MeetingView) {
    val since = remember { System.currentTimeMillis() }
    Column(Modifier.fillMaxSize()) {
        CallHeader(call, view, since)
        CallBanners(call, view)
        Box(Modifier.weight(1f).fillMaxWidth()) {
            CallStage(call, view, Modifier.fillMaxSize().padding(10.dp))
            ReactionsOverlay(view.reactions, Modifier.align(Alignment.BottomCenter).padding(bottom = 20.dp))
        }
        if (view.captions) CaptionsBand(view.lines)
        ControlBar(call, view)
    }
}

/** What the call is, how long the person has been in it, and the way back to the app. */
@Composable
private fun CallHeader(call: CallModel, view: MeetingView, since: Long) {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) {
        while (true) {
            delay(1000)
            now = System.currentTimeMillis()
        }
    }
    Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        IconButton(onClick = { call.open = false }) { Icon(Icons.Filled.KeyboardArrowDown, contentDescription = stringResource(R.string.minimize)) }
        Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                if (view.recording == Recording.ON) {
                    val recorded = stringResource(R.string.recorded)
                    Box(Modifier.size(7.dp).background(Danger, CircleShape).semantics { contentDescription = recorded })
                }
                Text(view.title, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Text(DateUtils.formatElapsedTime(maxOf(0L, (now - since) / 1000)), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Box {
            IconButton(onClick = { call.panel = CallPanel.PEOPLE }) { Icon(Icons.Filled.People, contentDescription = stringResource(R.string.people)) }
            if (view.moderator && view.lobby.isNotEmpty()) Box(Modifier.align(Alignment.TopEnd).offset(x = (-8).dp, y = 8.dp).size(10.dp).background(Color(0xFFFF9F0A), CircleShape))
        }
    }
}

@Composable
private fun CallBanners(call: CallModel, view: MeetingView) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (view.recording == Recording.ON) {
            Box(Modifier.fillMaxWidth().background(Danger.copy(alpha = 0.18f)).padding(vertical = 6.dp), contentAlignment = Alignment.Center) { RecordingLine(view.transcript) }
        }
        if (view.phase == MeetingPhase.RECONNECTING) BannerLine(null, stringResource(R.string.connection_gone_detail), busy = true)
        if (view.elsewhere) BannerLine(Icons.Filled.PresentToAll, stringResource(R.string.also_on_other_device))
        val first = view.lobby.firstOrNull()
        AnimatedVisibility(view.moderator && first != null) {
            if (first != null) {
                Row(
                    Modifier.padding(horizontal = 10.dp).fillMaxWidth().background(Color.White.copy(alpha = 0.12f), RoundedCornerShape(12.dp)).padding(horizontal = 12.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Icon(Icons.Filled.Schedule, contentDescription = null)
                    Text(
                        if (view.lobby.size == 1) stringResource(R.string.waiting_in_lobby, first.name) else pluralStringResource(R.plurals.people_waiting, view.lobby.size, view.lobby.size),
                        style = MaterialTheme.typography.bodyMedium,
                        modifier = Modifier.weight(1f),
                    )
                    if (view.lobby.size == 1) {
                        Button(onClick = { call.engine.meetingAdmit(first.id, true) }) { Text(stringResource(R.string.let_in)) }
                        IconButton(onClick = { call.engine.meetingAdmit(first.id, false) }) { Icon(Icons.Filled.Close, contentDescription = stringResource(R.string.decline)) }
                    } else {
                        Button(onClick = { call.panel = CallPanel.PEOPLE }) { Text(stringResource(R.string.show)) }
                    }
                }
            }
        }
    }
}

@Composable
private fun RecordingLine(transcript: Boolean) {
    Row(Modifier.semantics(mergeDescendants = true) {}, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Box(Modifier.size(9.dp).background(Danger, CircleShape))
        Text(stringResource(if (transcript) R.string.recorded_transcribed else R.string.recorded), style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.Medium)
    }
}

@Composable
private fun BannerLine(icon: ImageVector?, text: String, busy: Boolean = false) {
    Row(
        Modifier.padding(horizontal = 10.dp).background(Color.White.copy(alpha = 0.08f), RoundedCornerShape(50)).padding(horizontal = 14.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        if (busy) CircularProgressIndicator(Modifier.size(14.dp), color = Color.White, strokeWidth = 2.dp) else if (icon != null) Icon(icon, contentDescription = null, modifier = Modifier.size(16.dp))
        Text(text, style = MaterialTheme.typography.bodySmall)
    }
}

/** The people and shared screens, in the chosen layout; a shared screen always takes the stage. */
@Composable
private fun CallStage(call: CallModel, view: MeetingView, modifier: Modifier) {
    val stage = view.stage
    if (stage != null) {
        val sharer = view.people.firstOrNull { it.screen == stage }
        Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(Modifier.weight(1f).fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(Color.Black)) {
                VideoTile(call, VideoSource.Remote(stage), Modifier.fillMaxSize(), fit = true)
                if (sharer != null) NameLabel(stringResource(R.string.sharing_screen, sharer.name), muted = false, modifier = Modifier.align(Alignment.BottomStart).padding(8.dp))
            }
            Filmstrip(call, view, view.people)
        }
    } else if (call.layout == CallLayout.SPEAKER && view.people.size > 1) {
        val main = view.people.firstOrNull { it.identity == view.speaker } ?: view.people.firstOrNull { !it.own } ?: view.people[0]
        Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
            PersonTile(call, main, view, Modifier.weight(1f).fillMaxWidth(), big = true)
            Filmstrip(call, view, view.people.filter { it.identity != main.identity })
        }
    } else {
        Gallery(call, view, modifier)
    }
}

/** Everyone in tiles that fill the screen however it is held; past a phone's worth they scroll. */
@Composable
private fun Gallery(call: CallModel, view: MeetingView, modifier: Modifier) {
    val gap = 8.dp
    BoxWithConstraints(modifier) {
        val count = maxOf(view.people.size, 1)
        val portrait = maxHeight >= maxWidth
        val columns = if (portrait) (if (count <= 2) 1 else if (count <= 6) 2 else 3) else (if (count <= 1) 1 else if (count <= 4) 2 else if (count <= 9) 3 else 4)
        val rows = (count + columns - 1) / columns
        val shownRows = if (portrait) (if (count <= 2) count else minOf(rows, 4)) else minOf(rows, 3)
        val height = maxOf((maxHeight - gap * (shownRows - 1)) / maxOf(shownRows, 1), 80.dp)
        LazyVerticalGrid(
            columns = GridCells.Fixed(columns),
            horizontalArrangement = Arrangement.spacedBy(gap),
            verticalArrangement = Arrangement.spacedBy(gap),
            userScrollEnabled = rows > shownRows,
        ) {
            items(view.people.size, key = { view.people[it].identity }) { index ->
                PersonTile(call, view.people[index], view, Modifier.height(height))
            }
        }
    }
}

@Composable
private fun Filmstrip(call: CallModel, view: MeetingView, people: List<MeetingPersonView>) {
    LazyRow(Modifier.height(150.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        items(people, key = { it.identity }) { person ->
            PersonTile(call, person, view, Modifier.width(120.dp).height(150.dp))
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun PersonTile(call: CallModel, person: MeetingPersonView, view: MeetingView, modifier: Modifier, big: Boolean = false) {
    var menu by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(14.dp)
    val ring by animateColorAsState(if (person.speaking) PresenceGreen else Color.Transparent, label = "speaking")
    val name = if (person.own) stringResource(R.string.you_suffix, person.name) else person.name
    val label = name + (if (person.microphone) "" else stringResource(R.string.muted_suffix)) + (if (person.hand) stringResource(R.string.hand_raised_suffix) else "")
    Box(
        modifier
            .clip(shape)
            .background(rgb(person.color).copy(alpha = 0.28f).compositeOver(TileBackground))
            .border(3.dp, ring, shape)
            .combinedClickable(onClick = {}, onLongClick = { if (view.moderator && !person.own) menu = true })
            .clearAndSetSemantics { contentDescription = label },
    ) {
        val key = person.camera
        if (key != null) {
            VideoTile(call, if (person.own) VideoSource.Own else VideoSource.Remote(key), Modifier.fillMaxSize(), mirrored = person.own && call.front)
        } else {
            BoxWithConstraints(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                val size = minOf(minOf(maxWidth, maxHeight) * (if (big) 0.38f else 0.46f), 120.dp)
                CallAvatar(person, size)
            }
        }
        Row(Modifier.align(Alignment.BottomStart).padding(8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            NameLabel(name, muted = !person.microphone)
            if (person.quality == "poor" || person.quality == "lost") {
                Box(Modifier.size(24.dp).background(Color.Black.copy(alpha = 0.55f), CircleShape), contentAlignment = Alignment.Center) {
                    Icon(Icons.Filled.WifiOff, contentDescription = stringResource(if (person.quality == "lost") R.string.no_connection else R.string.weak_connection), modifier = Modifier.size(14.dp))
                }
            }
        }
        if (person.hand) Text("✋", fontSize = if (big) 30.sp else 22.sp, modifier = Modifier.align(Alignment.TopEnd).padding(8.dp))
        DropdownMenu(menu, onDismissRequest = { menu = false }) { ModerationItems(call, person) { menu = false } }
    }
}

private fun Color.compositeOver(background: Color): Color {
    val a = alpha
    return Color(red * a + background.red * (1 - a), green * a + background.green * (1 - a), blue * a + background.blue * (1 - a))
}

@Composable
private fun CallAvatar(person: MeetingPersonView, size: Dp) {
    if (person.kind == ParticipantKind.PHONE && person.image == null) {
        Box(Modifier.size(size).background(rgb(person.color), CircleShape), contentAlignment = Alignment.Center) {
            Icon(Icons.Filled.Phone, contentDescription = null, tint = Color.White, modifier = Modifier.size(size * 0.38f))
        }
    } else {
        Avatar(PersonView(person.identity, person.name, person.initials, person.color, false, person.image, ""), size)
    }
}

@Composable
private fun NameLabel(text: String, muted: Boolean, modifier: Modifier = Modifier) {
    Row(
        modifier.background(Color.Black.copy(alpha = 0.55f), RoundedCornerShape(50)).padding(horizontal = 8.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        if (muted) Icon(Icons.Filled.MicOff, contentDescription = null, tint = Danger, modifier = Modifier.size(14.dp))
        Text(text, style = MaterialTheme.typography.labelMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** What a moderator may do with someone else; only shown to moderators. */
@Composable
private fun ModerationItems(call: CallModel, person: MeetingPersonView, close: () -> Unit) {
    if (person.microphone) DropdownMenuItem(text = { Text(stringResource(R.string.mute_microphone)) }, leadingIcon = { Icon(Icons.Filled.MicOff, null) }, onClick = { close(); call.engine.meetingMute(person.identity, "microphone") })
    if (person.camera != null) DropdownMenuItem(text = { Text(stringResource(R.string.turn_off_camera)) }, leadingIcon = { Icon(Icons.Filled.VideocamOff, null) }, onClick = { close(); call.engine.meetingMute(person.identity, "camera") })
    if (person.screen != null) DropdownMenuItem(text = { Text(stringResource(R.string.stop_screen_sharing)) }, leadingIcon = { Icon(Icons.Filled.PresentToAll, null) }, onClick = { close(); call.engine.meetingMute(person.identity, "screen") })
    if (person.hand) DropdownMenuItem(text = { Text(stringResource(R.string.lower_hand)) }, leadingIcon = { Icon(Icons.Filled.PanTool, null) }, onClick = { close(); call.engine.meetingLowerHand(person.identity) })
    HorizontalDivider()
    DropdownMenuItem(
        text = { Text(stringResource(R.string.remove_from_meeting), color = Danger) },
        leadingIcon = { Icon(Icons.Outlined.PersonRemove, null, tint = Danger) },
        onClick = { close(); call.engine.meetingRemove(person.identity) },
    )
}

@Composable
private fun CaptionsBand(lines: List<CaptionView>) {
    if (lines.isEmpty()) return
    Column(
        Modifier.padding(horizontal = 10.dp).padding(bottom = 8.dp).fillMaxWidth().heightIn(max = 84.dp)
            .background(Color.Black.copy(alpha = 0.72f), RoundedCornerShape(12.dp)).padding(horizontal = 14.dp, vertical = 8.dp)
            .semantics(mergeDescendants = true) {},
        verticalArrangement = Arrangement.spacedBy(3.dp, Alignment.Bottom),
    ) {
        for (line in lines.takeLast(3)) {
            Text(
                buildAnnotatedString {
                    withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append(line.name + ": ") }
                    append(line.text)
                },
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.alpha(if (line.finalText) 1f else 0.85f),
            )
        }
    }
}

@Composable
private fun ReactionsOverlay(reactions: List<MeetingReactionView>, modifier: Modifier) {
    Row(modifier.height(120.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.Bottom) {
        for (reaction in reactions.takeLast(6)) {
            androidx.compose.runtime.key(reaction.id) { FloatingReaction(reaction) }
        }
    }
}

@Composable
private fun FloatingReaction(reaction: MeetingReactionView) {
    val risen = remember { Animatable(0f) }
    LaunchedEffect(Unit) { risen.animateTo(1f, tween(3200, easing = LinearEasing)) }
    Column(
        Modifier.offset(y = (-60).dp * risen.value).alpha(1f - risen.value).clearAndSetSemantics {},
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Text(reaction.emoji, fontSize = 38.sp)
        Text(reaction.name, style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.SemiBold, modifier = Modifier.background(Color.Black.copy(alpha = 0.5f), RoundedCornerShape(50)).padding(horizontal = 6.dp, vertical = 2.dp))
    }
}

// Controls

/** The microphone, the camera, the loudspeaker, the chat, everything else, and leaving. */
@Composable
private fun ControlBar(call: CallModel, view: MeetingView) {
    var more by remember { mutableStateOf(false) }
    var info by remember { mutableStateOf(false) }
    Row(
        Modifier.fillMaxWidth().background(Color(0xFF0A0A0A)).padding(horizontal = 16.dp, vertical = 12.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        RoundButton(if (view.microphone) Icons.Filled.Mic else Icons.Filled.MicOff, stringResource(if (view.microphone) R.string.mute_microphone else R.string.unmute_microphone), on = view.microphone) { call.toggleMicrophone() }
        RoundButton(if (view.camera) Icons.Filled.Videocam else Icons.Filled.VideocamOff, stringResource(if (view.camera) R.string.turn_off_camera else R.string.turn_on_camera), on = view.camera) { call.toggleCamera() }
        RoundButton(if (call.loudspeaker) Icons.AutoMirrored.Filled.VolumeUp else Icons.Filled.Hearing, stringResource(if (call.loudspeaker) R.string.earpiece else R.string.loudspeaker), accent = call.loudspeaker) { call.toggleLoudspeaker() }
        Box {
            RoundButton(if (view.huddle) Icons.Outlined.ChatBubbleOutline else Icons.AutoMirrored.Outlined.Chat, stringResource(if (view.huddle) R.string.thread else R.string.chat)) { call.chat() }
            if (view.unread > 0u && !view.huddle) {
                Text(
                    minOf(view.unread, 99u).toString(),
                    style = MaterialTheme.typography.labelSmall,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.align(Alignment.TopEnd).offset(x = 4.dp, y = (-4).dp).background(BadgeRed, RoundedCornerShape(50)).padding(horizontal = 5.dp, vertical = 1.dp),
                )
            }
        }
        Box {
            RoundButton(if (view.hand) Icons.Filled.PanTool else Icons.Filled.MoreHoriz, stringResource(R.string.more), accent = view.hand || view.captions) { more = true }
            DropdownMenu(more, onDismissRequest = { more = false }) { MoreItems(call, view, { more = false }, { info = true }) }
        }
        RoundButton(Icons.Filled.CallEnd, stringResource(R.string.leave), fill = Danger) { call.leave() }
    }
    if (info) CallInfo(call, view) { info = false }
}

@Composable
private fun MoreItems(call: CallModel, view: MeetingView, close: () -> Unit, showInfo: () -> Unit) {
    Row(Modifier.padding(horizontal = 8.dp), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
        for (emoji in meetingReactions()) {
            Box(
                Modifier.size(40.dp).clip(CircleShape).clickable(onClickLabel = stringResource(R.string.react)) { close(); call.engine.meetingReact(emoji) },
                contentAlignment = Alignment.Center,
            ) { Text(emoji, fontSize = 22.sp) }
        }
    }
    HorizontalDivider()
    DropdownMenuItem(text = { Text(stringResource(if (view.hand) R.string.lower_hand else R.string.raise_hand)) }, leadingIcon = { Icon(Icons.Filled.PanTool, null) }, onClick = { close(); call.toggleHand() })
    DropdownMenuItem(text = { Text(stringResource(if (view.captions) R.string.turn_off_captions else R.string.turn_on_captions)) }, leadingIcon = { Icon(Icons.Outlined.ClosedCaption, null) }, onClick = { close(); call.toggleCaptions() })
    if (view.camera) DropdownMenuItem(text = { Text(stringResource(R.string.switch_camera)) }, leadingIcon = { Icon(Icons.Filled.Cameraswitch, null) }, onClick = { close(); call.switchCamera() })
    HorizontalDivider()
    for ((layout, title, icon) in listOf(Triple(CallLayout.GALLERY, R.string.gallery, Icons.Outlined.GridView), Triple(CallLayout.SPEAKER, R.string.speaker_view, Icons.Outlined.ViewAgenda))) {
        DropdownMenuItem(
            text = { Text(stringResource(title)) },
            leadingIcon = { Icon(icon, null) },
            trailingIcon = { if (call.layout == layout) Icon(Icons.Filled.Check, null) },
            onClick = { close(); call.choose(layout) },
        )
    }
    HorizontalDivider()
    DropdownMenuItem(text = { Text(stringResource(R.string.copy_guest_link)) }, leadingIcon = { Icon(Icons.Outlined.Link, null) }, onClick = { close(); call.invite() })
    if (view.dialIn != null || view.link != null) {
        DropdownMenuItem(text = { Text(stringResource(R.string.dial_in_and_link)) }, leadingIcon = { Icon(Icons.Filled.Phone, null) }, onClick = { close(); showInfo() })
    }
    if (view.moderator && view.recording != Recording.OFF) {
        val on = view.recording == Recording.ON
        DropdownMenuItem(text = { Text(stringResource(if (on) R.string.stop_recording else R.string.start_recording)) }, leadingIcon = { Icon(Icons.Outlined.RadioButtonChecked, null) }, onClick = { close(); call.engine.meetingRecord(!on) })
    }
    if (view.moderator) {
        HorizontalDivider()
        DropdownMenuItem(
            text = { Text(stringResource(R.string.end_for_everyone), color = Danger) },
            leadingIcon = { Icon(Icons.Filled.Close, null, tint = Danger) },
            onClick = { close(); call.engine.meetingEndForAll() },
        )
    }
}

@Composable
private fun RoundButton(icon: ImageVector, label: String, on: Boolean = true, accent: Boolean = false, fill: Color? = null, action: () -> Unit) {
    val background = fill ?: if (accent) Color.White.copy(alpha = 0.85f) else if (on) Color.White.copy(alpha = 0.12f) else Color.White.copy(alpha = 0.92f)
    val tint = if (fill != null) Color.White else if (accent) Color.Black else if (on) Color.White else Danger
    Box(
        Modifier.size(50.dp).clip(CircleShape).background(background).clickable(role = Role.Button, onClick = action).semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(22.dp))
    }
}

@Composable
private fun CallInfo(call: CallModel, view: MeetingView, close: () -> Unit) {
    val context = LocalContext.current
    AlertDialog(
        onDismissRequest = close,
        title = { Text(stringResource(R.string.dial_in_and_link)) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                view.link?.let { link ->
                    Text(stringResource(R.string.link), style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    SelectionContainer { Text(link, maxLines = 2, overflow = TextOverflow.Ellipsis) }
                    TextButton(onClick = { call.copy(link) }) { Text(stringResource(R.string.copy)) }
                }
                view.dialIn?.let { dialIn ->
                    Text(stringResource(R.string.by_phone), style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    for (number in dialIn.numbers) {
                        val digits = number.filter { it.isDigit() || it == '+' }
                        Text(
                            number,
                            color = MaterialTheme.colorScheme.primary,
                            modifier = Modifier.clickable { runCatching { context.startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:$digits"))) } },
                        )
                    }
                    SelectionContainer { Text(stringResource(R.string.dial_in_pin, dialIn.pin)) }
                }
            }
        },
        confirmButton = { TextButton(onClick = close) { Text(stringResource(R.string.done)) } },
    )
}

// Panels

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun CallChat(call: CallModel, view: MeetingView) {
    var draft by remember { mutableStateOf("") }
    val list = rememberLazyListState()
    DisposableEffect(Unit) {
        call.engine.meetingChatOpen(true)
        onDispose { call.engine.meetingChatOpen(false) }
    }
    LaunchedEffect(view.chat.size) { if (view.chat.isNotEmpty()) list.animateScrollToItem(view.chat.size - 1) }
    fun send() {
        val text = draft.trim()
        if (text.isEmpty()) return
        call.engine.meetingChat(text.take(2000))
        draft = ""
    }
    ModalBottomSheet(onDismissRequest = { call.panel = null }, containerColor = MaterialTheme.colorScheme.surface) {
        Column(Modifier.fillMaxWidth().imePadding()) {
            Text(stringResource(R.string.chat), style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(horizontal = 16.dp))
            LazyColumn(Modifier.weight(1f, fill = false).heightIn(min = 200.dp), state = list, contentPadding = androidx.compose.foundation.layout.PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                if (view.chat.isEmpty()) item { Text(stringResource(R.string.chat_empty), color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 20.dp)) }
                items(view.chat, key = { it.id }) { line ->
                    Column(Modifier.fillMaxWidth(), horizontalAlignment = if (line.own) Alignment.End else Alignment.Start, verticalArrangement = Arrangement.spacedBy(3.dp)) {
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            if (!line.own) Text(line.name, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold)
                            Text(line.time, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                        SelectionContainer {
                            Text(line.text, modifier = Modifier.background(if (line.own) Color.White.copy(alpha = 0.2f) else Color.White.copy(alpha = 0.1f), RoundedCornerShape(14.dp)).padding(horizontal = 12.dp, vertical = 8.dp))
                        }
                    }
                }
            }
            Row(Modifier.padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                TextField(
                    draft,
                    onValueChange = { draft = it },
                    placeholder = { Text(stringResource(R.string.message_to_everyone)) },
                    maxLines = 5,
                    shape = RoundedCornerShape(20.dp),
                    colors = TextFieldDefaults.colors(focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent),
                    modifier = Modifier.weight(1f),
                )
                IconButton(onClick = ::send, enabled = draft.isNotBlank()) { Icon(Icons.AutoMirrored.Filled.Send, contentDescription = stringResource(R.string.send)) }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun CallPeople(call: CallModel, view: MeetingView) {
    ModalBottomSheet(onDismissRequest = { call.panel = null }, containerColor = MaterialTheme.colorScheme.surface) {
        LazyColumn(Modifier.fillMaxWidth(), contentPadding = androidx.compose.foundation.layout.PaddingValues(bottom = 24.dp)) {
            item { Text(stringResource(R.string.people), style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(horizontal = 16.dp)) }
            if (view.moderator && view.lobby.isNotEmpty()) {
                item { PanelSection(stringResource(R.string.in_the_lobby)) }
                items(view.lobby, key = { "lobby:" + it.id }) { guest ->
                    Row(Modifier.padding(horizontal = 16.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(guest.name, modifier = Modifier.weight(1f))
                        Button(onClick = { call.engine.meetingAdmit(guest.id, true) }) { Text(stringResource(R.string.let_in)) }
                        IconButton(onClick = { call.engine.meetingAdmit(guest.id, false) }) { Icon(Icons.Filled.Close, contentDescription = stringResource(R.string.decline)) }
                    }
                }
            }
            val hands = view.people.filter { it.hand }
            if (hands.isNotEmpty()) {
                item { PanelSection(stringResource(R.string.hand_raised)) }
                items(hands, key = { "hand:" + it.identity }) { PersonRow(call, it, view) }
            }
            item { PanelSection(stringResource(R.string.in_the_meeting_count, view.people.size.toString())) }
            items(view.people, key = { "in:" + it.identity }) { PersonRow(call, it, view) }
            item {
                DropdownMenuItem(text = { Text(stringResource(R.string.copy_guest_link)) }, leadingIcon = { Icon(Icons.Outlined.Link, null) }, onClick = { call.invite() }, modifier = Modifier.padding(horizontal = 4.dp))
            }
        }
    }
}

@Composable
private fun PanelSection(title: String) {
    Text(title, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 6.dp))
}

@Composable
private fun PersonRow(call: CallModel, person: MeetingPersonView, view: MeetingView) {
    var menu by remember { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        CallAvatar(person, 32.dp)
        Column(Modifier.weight(1f)) {
            Text(if (person.own) stringResource(R.string.you_suffix, person.name) else person.name, maxLines = 1, overflow = TextOverflow.Ellipsis)
            val role = listOfNotNull(
                if (person.moderator) stringResource(R.string.moderator) else null,
                if (person.kind == ParticipantKind.GUEST) stringResource(R.string.guest) else null,
                if (person.kind == ParticipantKind.PHONE) stringResource(R.string.phone) else null,
            )
            if (role.isNotEmpty()) Text(role.joinToString(" · "), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        if (person.hand) Text("✋")
        if (person.screen != null) Icon(Icons.Filled.PresentToAll, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
        Icon(
            if (!person.microphone) Icons.Filled.MicOff else if (person.speaking) Icons.Filled.GraphicEq else Icons.Filled.Mic,
            contentDescription = null,
            tint = if (person.microphone) MaterialTheme.colorScheme.onSurfaceVariant else Danger,
        )
        if (view.moderator && !person.own) {
            Box {
                IconButton(onClick = { menu = true }) { Icon(Icons.Filled.MoreVert, contentDescription = stringResource(R.string.more)) }
                DropdownMenu(menu, onDismissRequest = { menu = false }) { ModerationItems(call, person) { menu = false } }
            }
        }
    }
}
