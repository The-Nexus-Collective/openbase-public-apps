package one.openbase.openteams.ui

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.view.Choreographer
import android.view.View
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.Executors
import one.openbase.openteams.Camera
import one.openbase.openteams.CallModel
import uniffi.openteams_engine.Engine

/** Where a tile's picture comes from: a video of the call by its key, or the own camera. */
sealed interface VideoSource {
    data class Remote(val key: String) : VideoSource
    data object Own : VideoSource
}

/**
 * A video of the call. It asks for frames only while on screen and at the size it shows them,
 * so the engine receives each video in the quality it is seen in.
 */
@Composable
fun VideoTile(call: CallModel, source: VideoSource, modifier: Modifier = Modifier, fit: Boolean = false, mirrored: Boolean = false) {
    AndroidView(
        factory = { VideoView(it, call.engine, call.camera) },
        update = {
            it.source = source
            it.fit = fit
            it.mirrored = mirrored
        },
        onRelease = { it.source = null },
        modifier = modifier,
    )
}

private class VideoView(context: Context, private val engine: Engine, private val camera: Camera) : View(context), Choreographer.FrameCallback {
    private class Shown(val bitmap: Bitmap, val rotation: Int)

    private val paint = Paint(Paint.FILTER_BITMAP_FLAG)
    private val matrix = Matrix()
    private var shown: Shown? = null
    /** The bitmap the next frame is drawn into, off the main thread; never the one shown. */
    private var spare: Bitmap? = null
    private var serial = 0L
    private var busy = false
    private var scheduled = false
    private var asked = 0L

    var source: VideoSource? = null
        set(value) {
            if (value == field) return
            field = value
            serial = 0
            if (value == null) {
                shown = null
                invalidate()
            }
            schedule()
        }

    var fit = false
        set(value) {
            if (value != field) { field = value; invalidate() }
        }

    var mirrored = false
        set(value) {
            if (value != field) { field = value; invalidate() }
        }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        schedule()
    }

    private fun schedule() {
        if (scheduled || !isAttachedToWindow || source == null) return
        scheduled = true
        Choreographer.getInstance().postFrameCallback(this)
    }

    override fun doFrame(frameTimeNanos: Long) {
        scheduled = false
        val source = source ?: return
        if (!isAttachedToWindow) return
        if (!busy && width > 1 && frameTimeNanos - asked >= FRAME_NANOS) {
            busy = true
            asked = frameTimeNanos
            val after = serial
            val target = spare
            val w = width
            val h = height
            pool.execute {
                val next = runCatching { fetch(source, w, h, after, target) }.getOrNull()
                post {
                    busy = false
                    if (next != null && this.source == source) {
                        spare = shown?.bitmap
                        shown = next.first
                        serial = next.second
                        invalidate()
                    }
                }
            }
        }
        schedule()
    }

    private fun fetch(source: VideoSource, width: Int, height: Int, after: Long, target: Bitmap?): Pair<Shown, Long>? = when (source) {
        is VideoSource.Remote -> engine.meetingFrame(source.key, width.toUInt(), height.toUInt(), after.toULong())?.let { frame ->
            val w = frame.width.toInt()
            val h = frame.height.toInt()
            if (w <= 0 || h <= 0 || frame.bgra.size < w * h * 4) return null
            val pixels = IntArray(w * h)
            ByteBuffer.wrap(frame.bgra).order(ByteOrder.LITTLE_ENDIAN).asIntBuffer().get(pixels)
            val bitmap = reuse(target, w, h)
            bitmap.setPixels(pixels, 0, w, 0, 0, w, h)
            Shown(bitmap, frame.rotation.toInt() % 360) to frame.serial.toLong()
        }
        VideoSource.Own -> camera.frame(after) { picture ->
            val bitmap = reuse(target, picture.width, picture.height)
            bitmap.setPixels(picture.pixels, 0, picture.width, 0, 0, picture.width, picture.height)
            Shown(bitmap, 0) to picture.serial
        }
    }

    private fun reuse(bitmap: Bitmap?, width: Int, height: Int): Bitmap =
        bitmap?.takeIf { it.width == width && it.height == height }
            ?: Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888).apply { setHasAlpha(false) }

    override fun onDraw(canvas: Canvas) {
        val shown = shown ?: return
        val bitmap = shown.bitmap
        val turned = shown.rotation % 180 != 0
        val w = (if (turned) bitmap.height else bitmap.width).toFloat()
        val h = (if (turned) bitmap.width else bitmap.height).toFloat()
        val scale = if (fit) minOf(width / w, height / h) else maxOf(width / w, height / h)
        matrix.reset()
        matrix.postTranslate(-bitmap.width / 2f, -bitmap.height / 2f)
        matrix.postRotate(shown.rotation.toFloat())
        matrix.postScale(if (mirrored) -scale else scale, scale)
        matrix.postTranslate(width / 2f, height / 2f)
        canvas.save()
        canvas.clipRect(0, 0, width, height)
        canvas.drawBitmap(bitmap, matrix, paint)
        canvas.restore()
    }

    private companion object {
        const val FRAME_NANOS = 1_000_000_000L / 30
        val pool = Executors.newFixedThreadPool(2) { Thread(it, "openteams-frames") }
    }
}
