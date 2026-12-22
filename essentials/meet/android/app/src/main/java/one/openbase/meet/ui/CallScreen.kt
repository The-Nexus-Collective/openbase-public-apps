package one.openbase.meet.ui

import android.app.Activity
import androidx.activity.compose.BackHandler
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.automirrored.filled.VolumeUp
import androidx.compose.material.icons.automirrored.outlined.Chat
import androidx.compose.material.icons.filled.CallEnd
import androidx.compose.material.icons.filled.Cameraswitch
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.FiberManualRecord
import androidx.compose.material.icons.filled.GraphicEq
import androidx.compose.material.icons.filled.Hearing
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.MicOff
import androidx.compose.material.icons.filled.MoreHoriz
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.PanTool
import androidx.compose.material.icons.filled.People
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Videocam
import androidx.compose.material.icons.filled.VideocamOff
import androidx.compose.material.icons.outlined.DoNotTouch
import androidx.compose.material.icons.outlined.EmojiEmotions
import androidx.compose.material.icons.outlined.Link
import androidx.compose.material.icons.outlined.PersonAdd
import androidx.compose.material.icons.outlined.PersonRemove
import androidx.compose.material.icons.outlined.RadioButtonChecked
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.view.WindowCompat
import one.openbase.meet.AppModel
import one.openbase.meet.CallModel
import one.openbase.meet.CallPanel
import one.openbase.meet.R
import uniffi.openmeet_engine.MeetingPersonView
import uniffi.openmeet_engine.MeetingPhase
import uniffi.openmeet_engine.MeetingReactionView
import uniffi.openmeet_engine.MeetingView
import uniffi.openmeet_engine.ParticipantKind
import uniffi.openmeet_engine.Recording
import uniffi.openmeet_engine.meetingReactions

private val CallBackground = Color(0xFF000000)
private val Panel = Color(0xFF1C1C1E)
private val Reconnecting = Color(0xD9FF9500)
private val Hand = Color(0xFFFFCC00)

private val CallColors = darkColorScheme(
    primary = Color(0xFF4ADE80),
    onPrimary = Color(0xFF052E14),
    surface = Panel,
    onSurface = Color(0xFFF2F2F2),
    surfaceContainer = Panel,
    surfaceContainerLow = Panel,
    surfaceContainerHigh = Color(0xFF262628),
    surfaceContainerHighest = Color(0xFF2F2F31),
    onSurfaceVariant = Color(0xFFB4B3B6),
    background = CallBackground,
    onBackground = Color(0xFFF2F2F2),
    outlineVariant = Color(0xFF3A3A3C),
)

/** The call over the whole screen: before going in, while waiting to be let in, in it, and after. */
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
                    MeetingPhase.PREJOIN -> Prejoin(model, view)
                    MeetingPhase.LIVE, MeetingPhase.RECONNECTING -> Live(model, view)
                    else -> Waiting(model, view)
                }
            }
            when (call.panel) {
                CallPanel.CHAT -> ChatSheet(model, view)
                CallPanel.PEOPLE -> PeopleSheet(model, view)
                null -> Unit
            }
        }
    }
}

/** While a call runs and its screen is closed: the meeting, the microphone and leaving; a tap opens the call again. */
@Composable
fun CallBar(model: AppModel, view: MeetingView, modifier: Modifier = Modifier) {
    val call = model.call
    Surface(shape = RoundedCornerShape(16.dp), tonalElevation = 4.dp, shadowElevation = 8.dp, modifier = modifier.fillMaxWidth()) {
        Row(Modifier.padding(start = 14.dp, end = 10.dp, top = 8.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(
                Modifier.weight(1f).clickable(onClickLabel = stringResource(R.string.opens_the_call)) { call.open = true },
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                val on = view.camera && call.cameraLive
                Icon(
                    if (on) Icons.Filled.Videocam else Icons.Filled.VideocamOff,
                    stringResource(if (on) R.string.camera_on else R.string.your_camera_is_off),
                    tint = if (on) LiveGreen else MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Column(Modifier.weight(1f)) {
                    Text(view.title, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    model.texts.capture(view)?.let {
                        Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.labelMedium)
                    }
                    Text(model.texts.callState(view), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
            if (call.isIn) {
                SmallRound(
                    if (view.microphone) Icons.Filled.Mic else Icons.Filled.MicOff,
                    stringResource(if (view.microphone) R.string.mute else R.string.unmute),
                    if (view.microphone) MaterialTheme.colorScheme.surfaceVariant else Danger,
                    if (view.microphone) MaterialTheme.colorScheme.onSurface else Color.White,
                ) { call.toggleMicrophone() }
            }
            SmallRound(Icons.Filled.CallEnd, stringResource(R.string.leave), Danger, Color.White) { call.leave() }
        }
    }
}

@Composable
private fun SmallRound(icon: ImageVector, label: String, fill: Color, tint: Color, action: () -> Unit) {
    Box(
        Modifier.size(40.dp).clip(CircleShape).background(fill).clickable(role = Role.Button, onClick = action).semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(20.dp))
    }
}

// Before going in

/** Before going in: the person sees themselves, picks microphone and camera, and checks the speaker. */
@Composable
private fun Prejoin(model: AppModel, view: MeetingView) {
    val call = model.call
    Column(Modifier.fillMaxSize().padding(horizontal = 16.dp).padding(bottom = 12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = { call.leave() }) { Icon(Icons.Filled.Close, contentDescription = stringResource(R.string.cancel)) }
            Text(model.texts.callState(view), style = MaterialTheme.typography.titleSmall, textAlign = TextAlign.Center, modifier = Modifier.weight(1f))
            Spacer(Modifier.size(48.dp))
        }
        BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()) {
            val previewHeight = (maxHeight * 0.46f).coerceIn(180.dp, 420.dp)
            val wide = maxWidth > maxHeight && maxWidth >= 540.dp
            Row(Modifier.fillMaxSize(), horizontalArrangement = Arrangement.spacedBy(16.dp, Alignment.CenterHorizontally)) {
                if (wide) Preview(model, Modifier.weight(1f).fillMaxHeight())
                Column(if (wide) Modifier.weight(1f) else Modifier.widthIn(max = 480.dp).fillMaxWidth()) {
                    Column(
                        Modifier.weight(1f).verticalScroll(rememberScrollState()),
                        verticalArrangement = Arrangement.spacedBy(14.dp),
                    ) {
                        if (!wide) Preview(model, Modifier.fillMaxWidth().height(previewHeight))
                        DeviceChoices(model, view)
                    }
                    Button(
                        onClick = { call.join() },
                        shape = RoundedCornerShape(50),
                        colors = ButtonDefaults.buttonColors(containerColor = Action, contentColor = Color.White),
                        modifier = Modifier.fillMaxWidth().padding(top = 10.dp).heightIn(min = 50.dp),
                    ) { Text(stringResource(R.string.join_now), style = MaterialTheme.typography.titleMedium) }
                }
            }
        }
    }
}

@Composable
private fun Preview(model: AppModel, modifier: Modifier) {
    val call = model.call
    Box(modifier.clip(RoundedCornerShape(26.dp)).background(Panel)) {
        if (call.cameraOn && call.cameraLive) {
            VideoTile(call, VideoSource.Own, Modifier.fillMaxSize(), mirrored = call.front)
            Box(Modifier.align(Alignment.BottomEnd).padding(12.dp)) {
                SmallRound(Icons.Filled.Cameraswitch, stringResource(R.string.switch_camera), Color.Black.copy(alpha = 0.55f), Color.White) { call.switchCamera() }
            }
        } else {
            Column(Modifier.align(Alignment.Center), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Box(Modifier.size(104.dp).background(Color(0xFF636366), CircleShape), contentAlignment = Alignment.Center) {
                    Text(initials(model.account.name), fontSize = 40.sp, fontWeight = FontWeight.Medium, color = Color.White)
                }
                if (!call.cameraOn) Text(stringResource(R.string.your_camera_is_off), color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

@Composable
private fun DeviceChoices(model: AppModel, view: MeetingView) {
    val call = model.call
    Column(Modifier.padding(horizontal = 4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(view.title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)
        if (model.multipleWorkspaces) Text(view.workspace, color = MaterialTheme.colorScheme.onSurfaceVariant)
        if (view.people.isNotEmpty()) {
            Text(
                stringResource(R.string.in_the_call, model.texts.names(view.people.map { it.name })),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        model.texts.capture(view)?.let { CaptureLine(it) }
    }
    Column(Modifier.clip(RoundedCornerShape(26.dp)).background(Panel)) {
        Choice(stringResource(R.string.microphone), if (call.microphone) Icons.Filled.Mic else Icons.Filled.MicOff, call.microphone) { call.microphone = it }
        HorizontalDivider(Modifier.padding(start = 56.dp))
        Choice(stringResource(R.string.camera), if (call.cameraOn) Icons.Filled.Videocam else Icons.Filled.VideocamOff, call.cameraOn) { call.chooseCamera(it) }
        HorizontalDivider(Modifier.padding(start = 56.dp))
        ListItem(
            headlineContent = { Text(stringResource(R.string.speaker)) },
            leadingContent = { Icon(Icons.AutoMirrored.Filled.VolumeUp, contentDescription = null) },
            trailingContent = {
                OutlinedButton(onClick = { call.testSpeaker() }) {
                    Icon(Icons.Filled.PlayArrow, contentDescription = null, modifier = Modifier.size(18.dp).padding(end = 2.dp))
                    Text(stringResource(R.string.test_speaker))
                }
            },
            colors = ListItemDefaults.colors(containerColor = Color.Transparent),
        )
    }
}

/** The name at the start and the switch at the end; the symbols share one width so the names line up. */
@Composable
private fun Choice(name: String, icon: ImageVector, on: Boolean, onChange: (Boolean) -> Unit) {
    ListItem(
        headlineContent = { Text(name) },
        leadingContent = { Icon(icon, contentDescription = null) },
        trailingContent = { Switch(checked = on, onCheckedChange = onChange) },
        colors = ListItemDefaults.colors(containerColor = Color.Transparent),
    )
}

private fun initials(name: String): String =
    name.split(' ').filter { it.isNotBlank() }.take(2).joinToString("") { it.take(1) }.uppercase()

/** Connecting, waiting to be let in, turned away or ended. */
@Composable
private fun Waiting(model: AppModel, view: MeetingView) {
    val call = model.call
    Column(Modifier.fillMaxSize().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(18.dp)) {
        Spacer(Modifier.weight(1f))
        when (view.phase) {
            MeetingPhase.ENDED -> Icon(Icons.Filled.CheckCircle, contentDescription = null, modifier = Modifier.size(56.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
            MeetingPhase.DECLINED -> Icon(Icons.Outlined.DoNotTouch, contentDescription = null, modifier = Modifier.size(56.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
            else -> CircularProgressIndicator(color = Color.White)
        }
        Text(model.texts.callState(view), textAlign = TextAlign.Center, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(view.title, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.7f))
        Spacer(Modifier.weight(1f))
        if (view.phase == MeetingPhase.DECLINED) {
            Button(onClick = { call.engine.askMeetingAgain() }) { Text(stringResource(R.string.ask_again)) }
        }
        val over = view.phase == MeetingPhase.ENDED || view.phase == MeetingPhase.DECLINED
        OutlinedButton(onClick = { call.leave() }) { Text(stringResource(if (over) R.string.close else R.string.cancel)) }
    }
}

// In the call

@Composable
private fun Live(model: AppModel, view: MeetingView) {
    Column(Modifier.fillMaxSize()) {
        Header(model, view)
        if (view.phase == MeetingPhase.RECONNECTING) {
            Text(
                model.texts.callState(view),
                style = MaterialTheme.typography.bodySmall,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth().background(Reconnecting).padding(8.dp),
            )
        }
        Box(Modifier.weight(1f).fillMaxWidth()) {
            Stage(model, view, Modifier.fillMaxSize().padding(6.dp))
            Reactions(view.reactions, Modifier.align(Alignment.BottomStart).padding(start = 16.dp, bottom = 12.dp))
        }
        Controls(model, view)
    }
}

/** What the call is and how it stands, the way back to the app, the chat and the people. */
@Composable
private fun Header(model: AppModel, view: MeetingView) {
    val call = model.call
    Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        IconButton(onClick = { call.open = false }) { Icon(Icons.Filled.KeyboardArrowDown, contentDescription = stringResource(R.string.minimize)) }
        Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
            Text(view.title, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(model.texts.callState(view), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
        }
        model.texts.capture(view)?.let { capture ->
            Icon(
                if (view.recording == Recording.ON) Icons.Outlined.RadioButtonChecked else Icons.Filled.GraphicEq,
                contentDescription = capture,
                tint = Danger,
                modifier = Modifier.padding(horizontal = 6.dp).size(20.dp),
            )
        }
        Badged(view.unread.toInt()) {
            IconButton(onClick = { call.panel = CallPanel.CHAT }) { Icon(Icons.AutoMirrored.Outlined.Chat, contentDescription = stringResource(R.string.chat)) }
        }
        Badged(view.lobby.size) {
            IconButton(onClick = { call.panel = CallPanel.PEOPLE }) { Icon(Icons.Filled.People, contentDescription = stringResource(R.string.people)) }
        }
    }
}

@Composable
private fun Badged(count: Int, content: @Composable () -> Unit) {
    Box {
        content()
        if (count > 0) {
            Text(
                minOf(count, 99).toString(),
                style = MaterialTheme.typography.labelSmall,
                fontWeight = FontWeight.Bold,
                color = Color.White,
                modifier = Modifier.align(Alignment.TopEnd).offset(x = (-2).dp, y = 2.dp).background(Danger, RoundedCornerShape(50)).padding(horizontal = 5.dp, vertical = 1.dp),
            )
        }
    }
}

@Composable
private fun CaptureLine(text: String) {
    Row(Modifier.semantics(mergeDescendants = true) {}, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Icon(Icons.Filled.FiberManualRecord, contentDescription = null, tint = Danger, modifier = Modifier.size(12.dp))
        Text(text, style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.Medium)
    }
}

/**
 * Everyone in the call: a shared screen large on top with a strip of the people under it, or a
 * tile for each person, upright, in one column for one and two otherwise; they scroll past a
 * phone's worth.
 */
@Composable
private fun Stage(model: AppModel, view: MeetingView, modifier: Modifier) {
    val call = model.call
    val sharing = view.people.firstOrNull { it.screen != null }
    val screen = sharing?.screen
    if (sharing != null && screen != null) {
        Column(modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
            val label = stringResource(R.string.is_sharing_the_screen, sharing.name)
            Box(Modifier.weight(1f).fillMaxWidth().clip(RoundedCornerShape(22.dp)).background(Color.Black).semantics { contentDescription = label }) {
                VideoTile(call, VideoSource.Remote(screen), Modifier.fillMaxSize(), fit = true)
            }
            LazyRow(Modifier.height(150.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                items(view.people, key = { it.identity }) { Tile(model, view, it, Modifier.width(120.dp).height(150.dp)) }
            }
        }
    } else {
        LazyVerticalGrid(
            columns = GridCells.Fixed(if (view.people.size <= 1) 1 else 2),
            modifier = modifier,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            items(view.people.size, key = { view.people[it].identity }) { index ->
                Tile(model, view, view.people[index], Modifier.aspectRatio(0.75f))
            }
        }
    }
}

/** Someone in the call: their camera or their initials, their name, a muted mark and a raised hand; a ring while they speak. */
@Composable
private fun Tile(model: AppModel, view: MeetingView, person: MeetingPersonView, modifier: Modifier) {
    val call = model.call
    val shape = RoundedCornerShape(22.dp)
    val ring by animateColorAsState(if (person.speaking) LiveGreen else Color.Transparent, label = "speaking")
    val name = if (person.own) stringResource(R.string.you_suffix, person.name) else person.name
    val state = when {
        person.hand -> stringResource(R.string.hand_raised)
        person.speaking -> stringResource(R.string.speaking)
        !person.microphone -> stringResource(R.string.muted)
        else -> null
    }
    val sample = if (person.camera?.startsWith("demo:") == true) stringResource(R.string.sample_video) else null
    val label = listOfNotNull(name, state, sample).joinToString(", ")
    Box(modifier.clip(shape).background(rgb(person.color).copy(alpha = 0.35f)).border(3.dp, ring, shape).clearAndSetSemantics { contentDescription = label }) {
        val camera = person.camera
        if (camera != null) {
            VideoTile(call, if (person.own) VideoSource.Own else VideoSource.Remote(camera), Modifier.fillMaxSize(), mirrored = person.own && call.front)
        } else {
            Box(Modifier.align(Alignment.Center).size(72.dp).background(rgb(person.color), CircleShape), contentAlignment = Alignment.Center) {
                Text(person.initials, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.SemiBold, color = Color.White)
            }
        }
        Row(
            Modifier.align(Alignment.BottomStart).padding(8.dp).background(Color.Black.copy(alpha = 0.55f), RoundedCornerShape(50)).padding(horizontal = 10.dp, vertical = 5.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            if (!person.microphone) Icon(Icons.Filled.MicOff, contentDescription = null, tint = Color.White, modifier = Modifier.size(14.dp))
            Text(name, style = MaterialTheme.typography.labelMedium, color = Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (sample != null) {
            Text(sample, color = Color.White, style = MaterialTheme.typography.labelSmall,
                modifier = Modifier.align(Alignment.TopStart).padding(8.dp).background(Color.Black.copy(alpha = 0.65f), RoundedCornerShape(50)).padding(6.dp))
        }
        if (person.hand) {
            Box(Modifier.align(Alignment.TopEnd).padding(8.dp).size(32.dp).background(Hand, CircleShape), contentAlignment = Alignment.Center) {
                Icon(Icons.Filled.PanTool, contentDescription = null, tint = Color.Black, modifier = Modifier.size(16.dp))
            }
        }
    }
}

/** Reactions float up for a moment. */
@Composable
private fun Reactions(reactions: List<MeetingReactionView>, modifier: Modifier) {
    Column(modifier.clearAndSetSemantics {}, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        for (reaction in reactions.takeLast(5)) {
            key(reaction.id) { Floating(reaction) }
        }
    }
}

@Composable
private fun Floating(reaction: MeetingReactionView) {
    val risen = remember { Animatable(0f) }
    LaunchedEffect(Unit) { risen.animateTo(1f, tween(3200, easing = LinearEasing)) }
    Row(Modifier.offset(y = (-40).dp * risen.value).alpha(1f - risen.value * 0.8f), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(reaction.emoji, fontSize = 30.sp)
        Text(reaction.name, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

// Controls

/** The microphone, the camera, the loudspeaker, everything else, and leaving. */
@Composable
private fun Controls(model: AppModel, view: MeetingView) {
    val call = model.call
    var more by remember { mutableStateOf(false) }
    var confirmsEnd by remember(view.session) { mutableStateOf(false) }
    if (confirmsEnd && view.moderator) {
        EndDialog(view.title, { confirmsEnd = false }) { call.engine.meetingEndForAll() }
    }
    Row(
        Modifier.padding(horizontal = 12.dp, vertical = 8.dp).fillMaxWidth().clip(RoundedCornerShape(50)).background(Panel).padding(10.dp),
        horizontalArrangement = Arrangement.SpaceEvenly,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Round(if (view.microphone) Icons.Filled.Mic else Icons.Filled.MicOff, stringResource(if (view.microphone) R.string.mute else R.string.unmute), off = !view.microphone) { call.toggleMicrophone() }
        Round(if (view.camera) Icons.Filled.Videocam else Icons.Filled.VideocamOff, stringResource(if (view.camera) R.string.turn_camera_off else R.string.turn_camera_on), off = !view.camera) { call.toggleCamera() }
        Round(if (call.loudspeaker) Icons.AutoMirrored.Filled.VolumeUp else Icons.Filled.Hearing, stringResource(if (call.loudspeaker) R.string.earpiece else R.string.loudspeaker)) { call.toggleLoudspeaker() }
        Box {
            Round(if (view.hand) Icons.Filled.PanTool else Icons.Filled.MoreHoriz, stringResource(R.string.more), fill = if (view.hand) Hand else null, tint = if (view.hand) Color.Black else null) { more = true }
            DropdownMenu(more, onDismissRequest = { more = false }) { More(model, view, { confirmsEnd = true }) { more = false } }
        }
        Round(Icons.Filled.CallEnd, stringResource(R.string.leave), fill = Danger) { call.leave() }
    }
}

@Composable
private fun More(model: AppModel, view: MeetingView, confirmEnd: () -> Unit, close: () -> Unit) {
    val call = model.call
    val react = stringResource(R.string.react)
    Row(Modifier.padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
        Icon(Icons.Outlined.EmojiEmotions, contentDescription = react, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(end = 4.dp))
        for (emoji in meetingReactions()) {
            Box(
                Modifier.size(40.dp).clip(CircleShape).clickable(onClickLabel = react) {
                    close()
                    call.engine.meetingReact(emoji)
                },
                contentAlignment = Alignment.Center,
            ) { Text(emoji, fontSize = 22.sp) }
        }
    }
    HorizontalDivider()
    DropdownMenuItem(
        text = { Text(stringResource(if (view.hand) R.string.lower_hand else R.string.raise_hand)) },
        leadingIcon = { Icon(Icons.Filled.PanTool, null) },
        onClick = {
            close()
            call.toggleHand()
        },
    )
    if (view.camera) {
        DropdownMenuItem(
            text = { Text(stringResource(R.string.switch_camera)) },
            leadingIcon = { Icon(Icons.Filled.Cameraswitch, null) },
            onClick = {
                close()
                call.switchCamera()
            },
        )
    }
    if (view.moderator && view.transcript && view.recording != Recording.ON && view.roomKey != null) {
        DropdownMenuItem(
            text = { Text(stringResource(R.string.stop_transcript)) },
            leadingIcon = { Icon(Icons.Filled.GraphicEq, null) },
            onClick = {
                close()
                call.engine.meetingStopTranscript()
            },
        )
    }
    if (view.moderator && view.recording != Recording.OFF) {
        val on = view.recording == Recording.ON
        DropdownMenuItem(
            text = { Text(stringResource(if (on) R.string.stop_recording else R.string.start_recording)) },
            leadingIcon = { Icon(Icons.Outlined.RadioButtonChecked, null) },
            onClick = {
                close()
                call.engine.meetingRecord(!on)
            },
        )
    }
    if (view.moderator) {
        HorizontalDivider()
        DropdownMenuItem(
            text = { Text(stringResource(R.string.end_for_everyone), color = Danger) },
            leadingIcon = { Icon(Icons.Filled.Close, null, tint = Danger) },
            onClick = {
                close()
                confirmEnd()
            },
        )
    }
}

/** A round control: white while what it turns on is off, as the phone's own calls show it. */
@Composable
private fun Round(icon: ImageVector, label: String, off: Boolean = false, fill: Color? = null, tint: Color? = null, action: () -> Unit) {
    val background = fill ?: if (off) Color.White else Color.White.copy(alpha = 0.18f)
    val color = tint ?: if (off) Color.Black else Color.White
    Box(
        Modifier.size(56.dp).clip(CircleShape).background(background).clickable(role = Role.Button, onClick = action).semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, contentDescription = null, tint = color, modifier = Modifier.size(24.dp))
    }
}

// Over the call

/** The chat of the call. While it shows, what comes in counts as read. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ChatSheet(model: AppModel, view: MeetingView) {
    val call = model.call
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
        call.engine.meetingChat(text)
        draft = ""
    }
    ModalBottomSheet(onDismissRequest = { call.panel = null }, containerColor = MaterialTheme.colorScheme.surface) {
        Column(Modifier.fillMaxWidth().imePadding()) {
            Text(stringResource(R.string.chat), style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(horizontal = 16.dp))
            LazyColumn(Modifier.weight(1f, fill = false).heightIn(min = 200.dp), state = list, contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                if (view.chat.isEmpty()) {
                    item { Text(stringResource(R.string.no_messages_yet), color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(top = 40.dp)) }
                }
                items(view.chat, key = { it.id }) { line ->
                    Column(Modifier.fillMaxWidth(), horizontalAlignment = if (line.own) Alignment.End else Alignment.Start, verticalArrangement = Arrangement.spacedBy(3.dp)) {
                        Text(
                            if (line.own) line.time else stringResource(R.string.name_and_time, line.name, line.time),
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.padding(horizontal = 12.dp),
                        )
                        SelectionContainer {
                            Text(
                                line.text,
                                color = Color.White,
                                modifier = Modifier.widthIn(max = 300.dp).background(if (line.own) Action else Color.White.copy(alpha = 0.12f), RoundedCornerShape(18.dp)).padding(horizontal = 12.dp, vertical = 8.dp),
                            )
                        }
                    }
                }
            }
            Row(Modifier.padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                TextField(
                    draft,
                    onValueChange = { draft = it },
                    placeholder = { Text(stringResource(R.string.message)) },
                    maxLines = 4,
                    shape = RoundedCornerShape(20.dp),
                    colors = TextFieldDefaults.colors(focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent),
                    modifier = Modifier.weight(1f),
                )
                IconButton(onClick = ::send, enabled = draft.isNotBlank()) {
                    Icon(Icons.AutoMirrored.Filled.Send, contentDescription = stringResource(R.string.send), tint = if (draft.isNotBlank()) LiveGreen else MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
    }
}

/** Who is in the call and who waits to come in; moderators let guests in, mute and remove. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun PeopleSheet(model: AppModel, view: MeetingView) {
    val call = model.call
    ModalBottomSheet(onDismissRequest = { call.panel = null }, containerColor = MaterialTheme.colorScheme.surface) {
        LazyColumn(Modifier.fillMaxWidth(), contentPadding = PaddingValues(bottom = 24.dp)) {
            item { Text(stringResource(R.string.people), style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(horizontal = 16.dp)) }
            if (view.lobby.isNotEmpty()) {
                item { SectionTitle(stringResource(R.string.waiting_to_come_in)) }
                items(view.lobby, key = { "lobby:" + it.id }) { guest ->
                    Admission(guest.name, view.moderator) { call.engine.meetingAdmit(guest.id, it) }
                }
            }
            item { SectionTitle(stringResource(R.string.in_the_call, model.texts.count(view.people.size))) }
            items(view.people, key = { "in:" + it.identity }) { PersonRow(call, view, it) }
            item { SectionTitle(stringResource(R.string.invite)) }
            view.link?.let { link ->
                item { ActionRow(stringResource(R.string.share_the_meeting_link), leading = { RowIcon(Icons.Outlined.Link) }) { model.share(link) } }
            }
            val guestLink = view.guestLink
            if (guestLink != null) {
                item { ActionRow(stringResource(R.string.share_the_guest_link), leading = { RowIcon(Icons.Outlined.PersonAdd) }) { model.share(guestLink) } }
            } else if (view.moderator && view.guestsAllowed) {
                item { ActionRow(stringResource(R.string.create_a_guest_link), leading = { RowIcon(Icons.Outlined.PersonAdd) }) { call.engine.meetingInvite() } }
            }
            view.dialIn?.let { dialIn -> item { Column { DialIn(model, dialIn) } } }
        }
    }
}

@Composable
private fun PersonRow(call: CallModel, view: MeetingView, person: MeetingPersonView) {
    var menu by remember { mutableStateOf(false) }
    val note = listOfNotNull(
        if (person.moderator) stringResource(R.string.host) else null,
        if (person.kind == ParticipantKind.GUEST) stringResource(R.string.guest) else null,
        if (person.kind == ParticipantKind.PHONE) stringResource(R.string.by_phone) else null,
        if (person.speaking) stringResource(R.string.speaking) else null,
    )
    ListItem(
        headlineContent = { Text(if (person.own) stringResource(R.string.you_suffix, person.name) else person.name, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        supportingContent = if (note.isEmpty()) null else ({ Text(note.joinToString(" · ")) }),
        leadingContent = {
            Box(Modifier.size(32.dp).background(rgb(person.color), CircleShape), contentAlignment = Alignment.Center) {
                Text(person.initials, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, color = Color.White)
            }
        },
        trailingContent = {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                if (person.hand) Icon(Icons.Filled.PanTool, contentDescription = stringResource(R.string.hand_raised), tint = Hand)
                if (!person.microphone) Icon(Icons.Filled.MicOff, contentDescription = stringResource(R.string.muted), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                if (view.moderator && !person.own) {
                    Box {
                        IconButton(onClick = { menu = true }) { Icon(Icons.Filled.MoreVert, contentDescription = stringResource(R.string.more)) }
                        DropdownMenu(menu, onDismissRequest = { menu = false }) {
                            if (person.microphone) {
                                DropdownMenuItem(
                                    text = { Text(stringResource(R.string.mute)) },
                                    leadingIcon = { Icon(Icons.Filled.MicOff, null) },
                                    onClick = {
                                        menu = false
                                        call.engine.meetingMute(person.identity, "microphone")
                                    },
                                )
                            }
                            DropdownMenuItem(
                                text = { Text(stringResource(R.string.remove), color = Danger) },
                                leadingIcon = { Icon(Icons.Outlined.PersonRemove, null, tint = Danger) },
                                onClick = {
                                    menu = false
                                    call.engine.meetingRemove(person.identity)
                                },
                            )
                        }
                    }
                }
            }
        },
        colors = ListItemDefaults.colors(containerColor = Color.Transparent),
    )
}
