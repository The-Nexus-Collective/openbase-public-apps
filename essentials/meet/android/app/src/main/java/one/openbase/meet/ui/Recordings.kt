package one.openbase.meet.ui

import android.net.Uri
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import one.openbase.meet.AppModel
import one.openbase.meet.R
import uniffi.openmeet_engine.Failed
import uniffi.openmeet_engine.RoomView
import uniffi.openmeet_engine.TranscriptLine

@Composable
fun Recordings(model: AppModel, room: RoomView) {
    val capture = room.transcriptCapture
    if (!room.hasRecording && !room.recordingNow && !room.transcriptPending && capture == null) return
    val scope = rememberCoroutineScope()
    var loading by remember(room.key) { mutableStateOf(false) }
    var transcript by remember(room.key, capture) { mutableStateOf(false) }
    val unavailable = stringResource(R.string.recording_unavailable)
    SectionTitle(stringResource(R.string.recordings))
    if (room.recordingNow) SectionNote(stringResource(R.string.recording))
    when {
        room.recording != null && model.demo -> SectionNote(stringResource(R.string.demo_video))
        room.recording != null -> ActionRow(stringResource(R.string.play)) {
            if (!loading) {
                loading = true
                scope.launch {
                    try {
                        val link = withContext(Dispatchers.IO) { model.engine.recordingLink(room.key) }
                        val uri = Uri.parse(link)
                        if (uri.scheme == "https" && !uri.host.isNullOrEmpty()) model.browse(link) else model.say(unavailable)
                    } catch (error: Failed) {
                        model.say(error.message ?: unavailable)
                    } finally { loading = false }
                }
            }
        }
        room.hasRecording -> SectionNote(unavailable)
    }
    if (loading) CircularProgressIndicator()
    if (room.transcriptPending) SectionNote(stringResource(R.string.processing_transcript))
    if (capture != null) {
        ActionRow(stringResource(R.string.transcript)) { transcript = true }
        if (transcript) Transcript(model, room, capture) { transcript = false }
    }
}

@Composable
private fun Transcript(model: AppModel, room: RoomView, capture: String, close: () -> Unit) {
    var lines by remember { mutableStateOf(emptyList<TranscriptLine>()) }
    var next by remember { mutableStateOf<UInt?>(0u) }
    var loading by remember { mutableStateOf(true) }
    var problem by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(loading) {
        val from = next ?: return@LaunchedEffect
        if (!loading) return@LaunchedEffect
        problem = null
        try {
            val page = withContext(Dispatchers.IO) { model.engine.transcriptPage(room.key, capture, from) }
            lines = lines + page.lines
            next = page.next
        } catch (error: Failed) { problem = error.message }
        loading = false
    }
    Dialog(onDismissRequest = close) {
        Surface(shape = MaterialTheme.shapes.extraLarge) {
            Column(Modifier.padding(20.dp)) {
                Text(stringResource(R.string.transcript), style = MaterialTheme.typography.titleLarge)
                LazyColumn(Modifier.fillMaxWidth().weight(1f, fill = false)) {
                    if (room.transcriptPartial) item { Text(stringResource(R.string.partial_transcript)) }
                    items(lines) {
                        Text(it.speaker, style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 12.dp))
                        Text(it.text)
                    }
                    problem?.let { item { Text(it, color = MaterialTheme.colorScheme.error) } }
                    item {
                        if (loading) CircularProgressIndicator()
                        else if (next != null) Button(onClick = { loading = true }) { Text(stringResource(R.string.load_more)) }
                        else if (lines.isEmpty()) Text(stringResource(R.string.empty_transcript))
                    }
                }
                TextButton(onClick = close) { Text(stringResource(R.string.close)) }
            }
        }
    }
}
