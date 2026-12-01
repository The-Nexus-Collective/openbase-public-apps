package one.openbase.openteams

import android.content.Context
import android.util.Size
import android.view.OrientationEventListener
import android.view.Surface
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.core.content.ContextCompat
import androidx.lifecycle.ProcessLifecycleOwner
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.Executors

/**
 * The phone's camera for calls: the front or the back one, upright however the phone is held,
 * frames in BGRA handed to the engine and kept for the own tile. It runs while the app is in
 * front, as the phone allows.
 */
class Camera(private val context: Context) {
    /** A picture as colour ints (`0xAARRGGBB`, which are BGRA bytes in memory). */
    class Picture(val pixels: IntArray, val width: Int, val height: Int, val serial: Long)

    private val executor = Executors.newSingleThreadExecutor { Thread(it, "openteams-camera") }
    private val lock = Any()
    private var latest: Picture? = null
    private var spare: IntArray? = null
    private var serial = 0L
    private var generation = 0
    private var provider: ProcessCameraProvider? = null
    private var analysis: ImageAnalysis? = null

    /** Where the frames go besides the own tile: the engine while the camera is published. */
    @Volatile var push: ((width: Int, height: Int, stride: Int, bgra: ByteArray) -> Unit)? = null

    private val turning = object : OrientationEventListener(context) {
        override fun onOrientationChanged(degrees: Int) {
            if (degrees == ORIENTATION_UNKNOWN) return
            analysis?.targetRotation = when (degrees) {
                in 45 until 135 -> Surface.ROTATION_270
                in 135 until 225 -> Surface.ROTATION_180
                in 225 until 315 -> Surface.ROTATION_90
                else -> Surface.ROTATION_0
            }
        }
    }

    /** Starts the front or the back camera; `done` hears false without that camera. Main thread. */
    fun start(front: Boolean, done: (Boolean) -> Unit) {
        val started = ++generation
        val future = ProcessCameraProvider.getInstance(context)
        future.addListener({
            if (started != generation) return@addListener
            val ok = runCatching {
                val provider = future.get()
                val wanted = if (front) CameraSelector.DEFAULT_FRONT_CAMERA else CameraSelector.DEFAULT_BACK_CAMERA
                val selector = when {
                    provider.hasCamera(wanted) -> wanted
                    provider.hasCamera(CameraSelector.DEFAULT_FRONT_CAMERA) -> CameraSelector.DEFAULT_FRONT_CAMERA
                    else -> CameraSelector.DEFAULT_BACK_CAMERA
                }
                val analysis = ImageAnalysis.Builder()
                    .setResolutionSelector(
                        ResolutionSelector.Builder()
                            .setResolutionStrategy(ResolutionStrategy(Size(1280, 720), ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER))
                            .build(),
                    )
                    .setOutputImageFormat(ImageAnalysis.OUTPUT_IMAGE_FORMAT_RGBA_8888)
                    .setOutputImageRotationEnabled(true)
                    .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                    .build()
                analysis.setAnalyzer(executor, ::take)
                provider.unbindAll()
                provider.bindToLifecycle(ProcessLifecycleOwner.get(), selector, analysis)
                this.provider = provider
                this.analysis = analysis
                turning.enable()
            }.isSuccess
            done(ok)
        }, ContextCompat.getMainExecutor(context))
    }

    /** Main thread. */
    fun stop() {
        generation++
        turning.disable()
        analysis?.clearAnalyzer()
        provider?.unbindAll()
        analysis = null
        synchronized(lock) { latest = null }
    }

    /** Draws the newest picture newer than `after` with `draw`, under the camera's lock. */
    fun <T> frame(after: Long, draw: (Picture) -> T): T? = synchronized(lock) {
        latest?.takeIf { it.serial > after }?.let(draw)
    }

    private fun take(image: ImageProxy) {
        image.use {
            val width = image.width
            val height = image.height
            val plane = image.planes[0]
            val buffer = plane.buffer.order(ByteOrder.LITTLE_ENDIAN)
            val row = plane.rowStride
            val pixels = synchronized(lock) { spare?.takeIf { it.size == width * height } } ?: IntArray(width * height)
            // RGBA bytes read as little-endian ints are 0xAABBGGRR; red and blue trade places.
            for (y in 0 until height) {
                var at = y * row
                val start = y * width
                for (x in 0 until width) {
                    val p = buffer.getInt(at)
                    pixels[start + x] = (p and 0xFF00FF00.toInt()) or ((p and 0xFF) shl 16) or ((p ushr 16) and 0xFF)
                    at += 4
                }
            }
            push?.let { send ->
                val bytes = ByteArray(width * height * 4)
                ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).asIntBuffer().put(pixels)
                send(width, height, width * 4, bytes)
            }
            synchronized(lock) {
                spare = latest?.pixels
                latest = Picture(pixels, width, height, ++serial)
            }
        }
    }
}
