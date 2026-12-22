package one.openbase.openteams.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.statusBars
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
import androidx.compose.material.icons.automirrored.filled.Chat
import androidx.compose.material.icons.filled.Headphones
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import one.openbase.openteams.AppModel
import one.openbase.openteams.R
import one.openbase.openteams.Tab
import uniffi.openteams_engine.AlertView
import uniffi.openteams_engine.Phase
import uniffi.openteams_engine.RingView

@Composable
fun Root(model: AppModel) {
    OpenTeamsTheme(model.appearance) {
        Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
            Box(Modifier.fillMaxSize()) {
                when (model.account.phase) {
                    Phase.STARTING -> Unit
                    Phase.SIGNED_OUT, Phase.SIGNING_IN -> SignIn(model)
                    Phase.READY -> Column(Modifier.fillMaxSize()) {
                        // While the call is not on screen, a bar above the app shows it; the app
                        // below it then leaves the status bar to the bar.
                        val call = model.call.view?.takeIf { !model.call.open }
                        if (call != null) CallBar(model.call, call, Modifier.statusBarsPadding().padding(start = 12.dp, end = 12.dp, top = 4.dp, bottom = 6.dp))
                        Box(Modifier.weight(1f).then(if (call != null) Modifier.consumeWindowInsets(WindowInsets.statusBars) else Modifier)) { Main(model) }
                    }
                }
                val catchingUp = model.catchingUp && model.account.phase == Phase.READY
                if (catchingUp) CatchUpScreen(model)
                if (model.call.open && model.account.phase == Phase.READY) CallScreen(model)
                model.viewing?.let { if (model.account.phase == Phase.READY) ImageViewer(model, it) }
                Column(Modifier.statusBarsPadding().padding(horizontal = 12.dp).align(Alignment.TopCenter)) {
                    val ring = model.ring
                    AnimatedVisibility(ring != null && model.account.phase == Phase.READY, enter = slideInVertically() + fadeIn(), exit = slideOutVertically() + fadeOut()) {
                        if (ring != null) RingCard(model, ring)
                    }
                    // Catch up covers the banners, as a screen over the app: opening one would
                    // take the conversation Catch up is showing.
                    val banner = model.banner?.takeIf {
                        !catchingUp && model.call.view == null && !model.call.open && model.tab != Tab.SEARCH && ring == null
                    }
                    AnimatedVisibility(banner != null, enter = slideInVertically() + fadeIn(), exit = slideOutVertically() + fadeOut()) {
                        if (banner != null) AlertBanner(model, banner)
                    }
                }
                val notice = model.notice
                AnimatedVisibility(
                    notice != null,
                    modifier = Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(bottom = 96.dp),
                    enter = slideInVertically { it } + fadeIn(),
                    exit = slideOutVertically { it } + fadeOut(),
                ) {
                    if (notice != null) Toast(notice)
                }
            }
            model.profile?.let { ProfileSheet(model, it) }
            if (model.editingStatus) StatusSheet(model)
            model.sharing?.let { if (model.account.phase == Phase.READY) ShareSheet(model, it) }
        }
    }
}

@Composable
private fun Toast(text: String) {
    Surface(shape = RoundedCornerShape(50), tonalElevation = 6.dp, shadowElevation = 8.dp, modifier = Modifier.padding(horizontal = 24.dp)) {
        Text(text, style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.Center, modifier = Modifier.padding(horizontal = 16.dp, vertical = 10.dp))
    }
}

/** A message from elsewhere while the app is in front; a tap opens it, a swipe up hides it. */
@Composable
private fun AlertBanner(model: AppModel, alert: AlertView) {
    Surface(
        shape = RoundedCornerShape(18.dp),
        tonalElevation = 4.dp,
        shadowElevation = 10.dp,
        modifier = Modifier
            .fillMaxWidth()
            .padding(top = 6.dp)
            .clip(RoundedCornerShape(18.dp))
            .clickable { model.openBanner() }
            .pointerInputSwipeUp { model.hideBanner() },
    ) {
        Row(Modifier.padding(12.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Box(Modifier.size(32.dp).background(MaterialTheme.colorScheme.primary.copy(alpha = 0.12f), RoundedCornerShape(8.dp)), contentAlignment = Alignment.Center) {
                Icon(Icons.AutoMirrored.Filled.Chat, contentDescription = null, modifier = Modifier.size(18.dp))
            }
            Column(Modifier.weight(1f)) {
                Text(alert.title, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(alert.body, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

private fun Modifier.pointerInputSwipeUp(onSwipe: () -> Unit): Modifier = pointerInput(Unit) {
    var total = 0f
    detectVerticalDragGestures(onDragStart = { total = 0f }, onDragEnd = { if (total < -10f) onSwipe() }) { _, delta -> total += delta }
}

/**
 * A huddle someone started in a direct message rings the person, as Slack's invite does: who
 * calls, the ringtone, *Not now* and *Join*, until it is answered anywhere or rang long enough.
 */
@Composable
private fun RingCard(model: AppModel, ring: RingView) {
    Surface(shape = RoundedCornerShape(20.dp), tonalElevation = 6.dp, shadowElevation = 12.dp, modifier = Modifier.fillMaxWidth().padding(top = 6.dp)) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Avatar(ring.caller, 44.dp)
                Column(Modifier.weight(1f)) {
                    Text(ring.caller.name, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    val line = if (model.account.workspaces.size > 1) stringResource(R.string.huddle_invite_in, ring.workspaceName) else stringResource(R.string.huddle_invite)
                    Text(line, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedButton(onClick = { model.engine.dismissRing() }, modifier = Modifier.weight(1f)) { Text(stringResource(R.string.not_now)) }
                Button(
                    onClick = { model.call.huddle { model.engine.joinRing(null, null) } },
                    colors = ButtonDefaults.buttonColors(containerColor = HuddleGreen, contentColor = Color.White),
                    modifier = Modifier.weight(1f),
                ) {
                    Icon(Icons.Filled.Headphones, contentDescription = null, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.size(6.dp))
                    Text(stringResource(R.string.join))
                }
            }
        }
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
        Text(stringResource(R.string.welcome), style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center)
        Spacer(Modifier.height(10.dp))
        Text(stringResource(R.string.welcome_detail), color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
        Spacer(Modifier.weight(1f))
        Box(Modifier.widthIn(max = 480.dp).fillMaxWidth().height(52.dp), contentAlignment = Alignment.Center) {
            if (model.account.phase == Phase.SIGNING_IN) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
                    Text(stringResource(R.string.signing_in), color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            } else {
                Button(onClick = { model.signIn() }, shape = RoundedCornerShape(14.dp), modifier = Modifier.fillMaxSize()) {
                    Text(stringResource(R.string.sign_in), style = MaterialTheme.typography.titleMedium)
                }
            }
        }
    }
}
