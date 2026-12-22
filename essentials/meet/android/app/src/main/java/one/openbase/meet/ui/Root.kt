package one.openbase.meet.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Videocam
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import one.openbase.meet.AppModel
import one.openbase.meet.Host
import one.openbase.meet.R
import uniffi.openmeet_engine.Phase

@Composable
fun Root(model: AppModel) {
    val context = LocalContext.current
    val configuration = LocalConfiguration.current
    val language = model.account.language
    val localized = remember(context, configuration, language) { Host.localized(context, language) }
    CompositionLocalProvider(
        LocalContext provides localized,
        LocalConfiguration provides localized.resources.configuration,
        LocalResources provides localized.resources,
    ) {
        MeetContent(model)
    }
}

@Composable
private fun MeetContent(model: AppModel) {
    MeetTheme {
        Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
            Box(Modifier.fillMaxSize()) {
                when (model.account.phase) {
                    Phase.STARTING -> Unit
                    Phase.SIGNED_OUT, Phase.SIGNING_IN -> SignIn(model)
                    Phase.READY -> Main(model)
                }
                val call = model.call
                if (call.open && call.view != null) CallScreen(model)
                val notice = model.notice
                AnimatedVisibility(
                    notice != null,
                    modifier = Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(bottom = 88.dp),
                    enter = slideInVertically { it } + fadeIn(),
                    exit = slideOutVertically { it } + fadeOut(),
                ) {
                    if (notice != null) Notice(notice)
                }
            }
            if (model.account.phase == Phase.READY) {
                model.planning?.let { PlanSheet(model, it) }
                if (model.showsNew) NewMeetingSheet(model)
                if (model.showsJoin) JoinSheet(model)
                if (!model.showsJoin) model.entering?.let { EnteringDialog(model, it) }
            }
        }
    }
}

/**
 * The meetings of every workspace, and the open one: side by side on a tablet or a phone held
 * across, one over the other on a phone.
 */
@Composable
private fun Main(model: AppModel) {
    BoxWithConstraints(Modifier.fillMaxSize()) {
        if (maxWidth >= 720.dp) {
            Row(Modifier.fillMaxSize()) {
                Box(Modifier.weight(0.42f).fillMaxHeight()) { HomeScreen(model, callBar = false) }
                VerticalDivider()
                Box(Modifier.weight(0.58f).fillMaxHeight()) {
                    if (model.selected != null) {
                        RoomScreen(model, back = false)
                    } else {
                        Column(Modifier.fillMaxSize().statusBarsPadding()) {
                            CallBarSlot(model)
                            Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                                Icon(Icons.Outlined.Videocam, contentDescription = null, modifier = Modifier.size(48.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                                Spacer(Modifier.height(12.dp))
                                Text(stringResource(R.string.no_meeting_selected), color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                    }
                }
            }
        } else if (model.selected != null) {
            BackHandler { model.select(null) }
            RoomScreen(model, back = true)
        } else {
            HomeScreen(model, callBar = true)
        }
    }
}

/** The running call's bar, when the person closed the call's screen. */
@Composable
fun CallBarSlot(model: AppModel) {
    val view = model.call.view ?: return
    if (model.call.open) return
    CallBar(model, view, Modifier.padding(horizontal = 16.dp, vertical = 6.dp))
}

@Composable
private fun Notice(text: String) {
    Surface(shape = RoundedCornerShape(50), tonalElevation = 6.dp, shadowElevation = 8.dp, modifier = Modifier.padding(horizontal = 24.dp)) {
        Text(text, style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.Center, modifier = Modifier.padding(horizontal = 16.dp, vertical = 10.dp))
    }
}

@Composable
private fun SignIn(model: AppModel) {
    Column(
        Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding().padding(horizontal = 28.dp, vertical = 24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Spacer(Modifier.weight(1f))
        Image(
            painterResource(R.drawable.logo),
            contentDescription = null,
            modifier = Modifier.size(96.dp).shadow(12.dp, RoundedCornerShape(22.dp)).clip(RoundedCornerShape(22.dp)),
        )
        Spacer(Modifier.height(18.dp))
        Text(stringResource(R.string.welcome_to_meet), style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center)
        Spacer(Modifier.height(10.dp))
        Text(stringResource(R.string.the_meetings_of_all_your_workspaces), color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
        model.account.problem?.let {
            Spacer(Modifier.height(10.dp))
            Text(it, color = MaterialTheme.colorScheme.error, textAlign = TextAlign.Center)
        }
        Spacer(Modifier.weight(1f))
        Box(Modifier.widthIn(max = 480.dp).fillMaxWidth().height(52.dp), contentAlignment = Alignment.Center) {
            if (model.account.phase == Phase.SIGNING_IN) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
                    Text(stringResource(R.string.signing_in), color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            } else {
                Button(
                    onClick = { model.signIn() },
                    shape = RoundedCornerShape(14.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = Action, contentColor = Color.White),
                    modifier = Modifier.fillMaxSize(),
                ) {
                    Text(stringResource(R.string.sign_in_with_openbase_one), style = MaterialTheme.typography.titleMedium)
                }
            }
        }
    }
}
