package one.openbase.openteams.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Share
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChanged
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import one.openbase.openteams.AppModel
import one.openbase.openteams.ImageViewing
import one.openbase.openteams.R
import uniffi.openteams_engine.ConversationView
import uniffi.openteams_engine.FileView
import uniffi.openteams_engine.MessageView
import kotlin.math.abs
import kotlin.math.min

/** An image of a conversation as the viewer steps through them, with the message it came in. */
data class ViewerImage(val file: FileView, val message: MessageView, val path: String)

/** The images on the phone of a conversation or thread, in the order they were sent. */
fun viewerImages(conv: ConversationView?): List<ViewerImage> =
    if (conv == null) emptyList()
    else (listOfNotNull(conv.root) + conv.messages)
        .filter { !it.deleted && !it.notice }
        .flatMap { m -> m.files.mapNotNull { f -> f.preview?.takeIf { f.image }?.let { ViewerImage(f, m, it) } } }

private const val MOST_ZOOM = 4f
private const val TAP_ZOOM = 2.5f

/**
 * An image over the whole screen, as in Slack: swipe to the conversation's other images, pinch
 * or tap twice to zoom, pull down or back to close; a tap hides and shows who sent it, when,
 * and sharing.
 */
@Composable
fun ImageViewer(model: AppModel, viewing: ImageViewing) {
    val images = viewerImages(if (viewing.thread) model.thread else model.conversation)
    val index = images.indexOfFirst { it.file.id == viewing.file }
    // The image went away (deleted, another conversation opened): nothing left to show.
    LaunchedEffect(index < 0) { if (index < 0) model.viewing = null }
    if (index < 0) return
    BackHandler { model.viewing = null }
    val pager = rememberPagerState(initialPage = index) { images.size }
    LaunchedEffect(pager.settledPage) {
        images.getOrNull(pager.settledPage)?.let { if (it.file.id != model.viewing?.file) model.viewing = viewing.copy(file = it.file.id) }
    }
    // Messages loaded above move the image's place in the list; the pager follows it.
    LaunchedEffect(index) { if (pager.currentPage != index && !pager.isScrollInProgress) pager.scrollToPage(index) }
    var chrome by remember { mutableStateOf(true) }
    var pull by remember { mutableFloatStateOf(0f) }
    val shown = images[index]

    Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = 1f - min(abs(pull) / 1200f, 0.6f)))) {
        HorizontalPager(pager, Modifier.fillMaxSize(), key = { images[it].file.id }) { page ->
            ViewerPage(images[page], onTap = { chrome = !chrome }, onPull = { pull = it }, onDismiss = { model.viewing = null })
        }
        AnimatedVisibility(chrome && pull == 0f, Modifier.fillMaxSize(), enter = fadeIn(), exit = fadeOut()) {
            Column(Modifier.fillMaxSize()) {
                Row(
                    Modifier.fillMaxWidth().background(Color.Black.copy(alpha = 0.6f)).statusBarsPadding().padding(horizontal = 4.dp, vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    IconButton(onClick = { model.viewing = null }) {
                        Icon(Icons.Filled.Close, contentDescription = stringResource(R.string.close), tint = Color.White)
                    }
                    Avatar(shown.message.author, 32.dp)
                    Column(Modifier.weight(1f)) {
                        Text(shown.message.bot ?: shown.message.author.name, color = Color.White, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(shown.message.`when`, color = Color.White.copy(alpha = 0.7f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
                Spacer(Modifier.weight(1f))
                Row(
                    Modifier.fillMaxWidth().background(Color.Black.copy(alpha = 0.6f)).navigationBarsPadding().padding(start = 16.dp, end = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(shown.file.name, color = Color.White.copy(alpha = 0.7f), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                    IconButton(onClick = { model.share(shown.path) }) {
                        Icon(Icons.Filled.Share, contentDescription = stringResource(R.string.share), tint = Color.White)
                    }
                }
            }
        }
    }
}

/** One image, decoded at the size the screen can show zoomed in. */
@Composable
private fun ViewerPage(image: ViewerImage, onTap: () -> Unit, onPull: (Float) -> Unit, onDismiss: () -> Unit) {
    val metrics = LocalContext.current.resources.displayMetrics
    val pixels = min(metrics.widthPixels, metrics.heightPixels) * 2
    val bitmap by produceState<ImageBitmap?>(null, image.path) { value = Images.load(image.path, pixels)?.asImageBitmap() }
    var scale by remember { mutableFloatStateOf(1f) }
    var offset by remember { mutableStateOf(Offset.Zero) }
    var drag by remember { mutableFloatStateOf(0f) }
    fun bounded(to: Offset, size: IntSize): Offset {
        val x = size.width * (scale - 1) / 2
        val y = size.height * (scale - 1) / 2
        return Offset(to.x.coerceIn(-x, x), to.y.coerceIn(-y, y))
    }

    Box(
        Modifier
            .fillMaxSize()
            // Pull down to close, only while not zoomed in; the zoom below takes the drag first.
            .pointerInput(Unit) {
                detectVerticalDragGestures(
                    onDragEnd = {
                        if (abs(drag) > 120.dp.toPx()) onDismiss()
                        drag = 0f
                        onPull(0f)
                    },
                    onDragCancel = {
                        drag = 0f
                        onPull(0f)
                    },
                ) { change, dy ->
                    if (scale == 1f) {
                        change.consume()
                        drag += dy
                        onPull(drag)
                    }
                }
            }
            .pointerInput(Unit) {
                detectTapGestures(
                    onTap = { onTap() },
                    onDoubleTap = { at ->
                        if (scale > 1f) {
                            scale = 1f
                            offset = Offset.Zero
                        } else {
                            scale = TAP_ZOOM
                            offset = bounded((Offset(size.width / 2f, size.height / 2f) - at) * (TAP_ZOOM - 1), size)
                        }
                    },
                )
            }
            // Two fingers zoom; a zoomed image moves under one. Unzoomed, one finger is left to
            // the pager and the pull.
            .pointerInput(Unit) {
                awaitEachGesture {
                    awaitFirstDown(requireUnconsumed = false)
                    do {
                        val event = awaitPointerEvent()
                        if (event.changes.count { it.pressed } > 1 || scale > 1f) {
                            scale = (scale * event.calculateZoom()).coerceIn(1f, MOST_ZOOM)
                            offset = if (scale == 1f) Offset.Zero else bounded(offset + event.calculatePan(), size)
                            event.changes.forEach { if (it.positionChanged()) it.consume() }
                        }
                    } while (event.changes.any { it.pressed })
                }
            },
    ) {
        val loaded = bitmap
        if (loaded == null) {
            CircularProgressIndicator(Modifier.align(Alignment.Center), color = Color.White)
        } else {
            Image(
                loaded,
                contentDescription = image.file.name,
                contentScale = ContentScale.Fit,
                modifier = Modifier.fillMaxSize().graphicsLayer {
                    scaleX = scale
                    scaleY = scale
                    translationX = offset.x
                    translationY = offset.y + drag
                },
            )
        }
    }
}
