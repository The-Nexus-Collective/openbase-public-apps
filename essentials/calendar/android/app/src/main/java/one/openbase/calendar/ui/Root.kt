package one.openbase.calendar.ui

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
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import one.openbase.calendar.AppModel
import one.openbase.calendar.R
import uniffi.calendar_engine.NoticeView
import uniffi.calendar_engine.Phase

@Composable
fun Root(model: AppModel) {
    CalendarTheme {
        Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
            Box(Modifier.fillMaxSize()) {
                when (model.account.phase) {
                    Phase.STARTING -> Unit
                    Phase.SIGNED_OUT, Phase.SIGNING_IN -> SignIn(model)
                    Phase.READY -> Main(model)
                }
                val notice = model.notice
                AnimatedVisibility(
                    notice != null,
                    modifier = Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(bottom = 88.dp),
                    enter = slideInVertically { it } + fadeIn(),
                    exit = slideOutVertically { it } + fadeOut(),
                ) {
                    if (notice != null) Notice(model, notice)
                }
            }
            if (model.account.phase == Phase.READY) {
                model.editing?.let { Editor(model, it) }
                if (model.showsCalendars) CalendarsSheet(model)
            }
        }
    }
}

/**
 * The agenda of every workspace, and the event: side by side on a tablet or a phone held
 * across, one over the other on a phone.
 */
@Composable
private fun Main(model: AppModel) {
    BoxWithConstraints(Modifier.fillMaxSize()) {
        if (maxWidth >= 720.dp) {
            Row(Modifier.fillMaxSize()) {
                Box(Modifier.weight(0.45f).fillMaxHeight()) { AgendaScreen(model) }
                VerticalDivider()
                Box(Modifier.weight(0.55f).fillMaxHeight()) {
                    if (model.selected != null) {
                        EventScreen(model, back = false)
                    } else {
                        Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                            Icon(Icons.Outlined.CalendarMonth, contentDescription = null, modifier = Modifier.size(48.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                            Spacer(Modifier.height(12.dp))
                            Text(stringResource(R.string.no_event_selected), color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                }
            }
        } else if (model.selected != null) {
            BackHandler { model.select(null) }
            EventScreen(model, back = true)
        } else {
            AgendaScreen(model)
        }
    }
}

/** The notice of the last change, with Undo when it can be undone. */
@Composable
private fun Notice(model: AppModel, notice: NoticeView) {
    Surface(shape = RoundedCornerShape(50), tonalElevation = 6.dp, shadowElevation = 8.dp, modifier = Modifier.padding(horizontal = 24.dp)) {
        Row(Modifier.padding(start = 16.dp, end = if (notice.undo) 4.dp else 16.dp, top = 4.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(notice.text, style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.Center, modifier = Modifier.padding(vertical = 6.dp))
            if (notice.undo) {
                TextButton(onClick = { model.undo() }) { Text(stringResource(R.string.undo), fontWeight = FontWeight.SemiBold) }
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
        Text(stringResource(R.string.welcome_to_calendar), style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center)
        Spacer(Modifier.height(10.dp))
        Text(stringResource(R.string.the_calendars_of_all_your_workspaces_in_one), color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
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
                Button(onClick = { model.signIn() }, shape = RoundedCornerShape(14.dp), modifier = Modifier.fillMaxSize()) {
                    Text(stringResource(R.string.sign_in_with_openbase_one), style = MaterialTheme.typography.titleMedium)
                }
            }
        }
    }
}
