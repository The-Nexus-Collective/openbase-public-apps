package one.openbase.openteams.ui

import android.Manifest
import android.media.MediaPlayer
import android.media.MediaRecorder
import android.os.Build
import android.widget.VideoView
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.FileProvider
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.findViewTreeLifecycleOwner
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import one.openbase.openteams.AppModel
import one.openbase.openteams.Host
import one.openbase.openteams.R

internal enum class Clip { VOICE, VIDEO }

/** The camera writes to a private cache file. Only Attach puts a copy in the outbox. */
@Composable
internal fun CaptureClip(model: AppModel, thread: Boolean, clip: Clip, close: () -> Unit) {
    val context = LocalContext.current
    val lifecycle = LocalView.current.findViewTreeLifecycleOwner()?.lifecycle
    val scope = rememberCoroutineScope()
    val video = clip == Clip.VIDEO
    val unavailable = stringResource(R.string.clip_unavailable)
    val failed = stringResource(R.string.clip_error)
    var file by remember { mutableStateOf<File?>(null) }
    var recorder by remember { mutableStateOf<MediaRecorder?>(null) }
    var audio by remember { mutableStateOf<MediaPlayer?>(null) }
    var preview by remember { mutableStateOf<VideoView?>(null) }
    var ready by remember { mutableStateOf(false) }
    var saving by remember { mutableStateOf(false) }

    fun fail(message: String) {
        model.say(message)
        close()
    }

    fun stop() {
        val current = recorder ?: return
        recorder = null
        val stopped = runCatching { current.stop() }.isSuccess
        current.release()
        if (stopped) ready = true else fail(failed)
    }

    DisposableEffect(lifecycle) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_STOP) {
                stop()
                audio?.pause()
                preview?.pause()
            }
        }
        lifecycle?.addObserver(observer)
        onDispose {
            lifecycle?.removeObserver(observer)
            recorder?.release()
            audio?.release()
            preview?.stopPlayback()
            file?.delete()
        }
    }

    val camera = rememberLauncherForActivityResult(ActivityResultContracts.CaptureVideo()) { captured ->
        if (!captured) close() else if ((file?.length() ?: 0) > 0) ready = true else fail(failed)
    }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (!granted || model.call.open || model.call.view != null) {
            fail(unavailable)
        } else {
            runCatching {
                val target = File.createTempFile("clip-", if (video) ".mp4" else ".m4a", context.cacheDir)
                file = target
                if (video) {
                    camera.launch(FileProvider.getUriForFile(context, context.packageName + ".files", target))
                } else {
                    @Suppress("DEPRECATION")
                    val mic = if (Build.VERSION.SDK_INT >= 31) MediaRecorder(context) else MediaRecorder()
                    recorder = mic
                    mic.setAudioSource(MediaRecorder.AudioSource.MIC)
                    mic.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
                    mic.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
                    mic.setAudioSamplingRate(44_100)
                    mic.setAudioEncodingBitRate(96_000)
                    mic.setOutputFile(target)
                    mic.prepare()
                    mic.start()
                }
            }.onFailure { fail(unavailable) }
        }
    }
    LaunchedEffect(model.call.open, model.call.view != null) {
        if (model.call.open || model.call.view != null) fail(unavailable)
        else if (video && file == null) permission.launch(Manifest.permission.CAMERA)
    }
    if (video && !ready) return

    AlertDialog(
        // A tap beside the dialog or Back must not lose a recording: only Discard does.
        onDismissRequest = { if (recorder == null && !ready) close() },
        title = { Text(stringResource(if (video) R.string.record_video else R.string.record_voice)) },
        text = {
            Column {
                if (recorder != null) {
                    // On the dialog's own view: a call that ends the recording keeps the activity's screen on itself.
                    val view = LocalView.current
                    DisposableEffect(view) {
                        view.keepScreenOn = true
                        onDispose { view.keepScreenOn = false }
                    }
                    Text(stringResource(R.string.clip_recording))
                }
                if (ready && video) {
                    AndroidView(
                        modifier = Modifier.fillMaxWidth().height(220.dp),
                        factory = { ctx ->
                            VideoView(ctx).apply {
                                preview = this
                                setOnErrorListener { _, _, _ -> fail(failed); true }
                                setVideoPath(file?.path)
                                seekTo(1)
                            }
                        },
                    )
                }
                if (ready) {
                    TextButton(onClick = {
                        runCatching {
                            if (video) {
                                preview?.seekTo(0)
                                preview?.start()
                            } else {
                                audio?.release()
                                val player = MediaPlayer()
                                audio = player
                                player.setDataSource(requireNotNull(file).path)
                                player.prepare()
                                player.start()
                            }
                        }.onFailure { fail(failed) }
                    }) { Text(stringResource(R.string.clip_play)) }
                }
            }
        },
        confirmButton = {
            TextButton(enabled = !saving, onClick = {
                when {
                    ready -> {
                        saving = true
                        scope.launch {
                            val attachment = withContext(Dispatchers.IO) {
                                file?.let {
                                    val uri = FileProvider.getUriForFile(context, context.packageName + ".files", it)
                                    Host.adopt(context, uri, model.demo)
                                }
                            }
                            if (attachment == null) fail(failed) else {
                                model.engine.attachFiles(thread, listOf(attachment))
                                close()
                            }
                        }
                    }
                    recorder != null -> stop()
                    else -> permission.launch(Manifest.permission.RECORD_AUDIO)
                }
            }) {
                Text(stringResource(if (ready) R.string.attach else if (recorder != null) R.string.stop else R.string.clip_start))
            }
        },
        dismissButton = {
            TextButton(enabled = !saving, onClick = close) { Text(stringResource(R.string.discard)) }
        },
    )
}
