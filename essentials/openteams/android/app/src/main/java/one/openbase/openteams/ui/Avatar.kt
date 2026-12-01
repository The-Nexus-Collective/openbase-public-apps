package one.openbase.openteams.ui

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.LruCache
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import uniffi.openteams_engine.PersonView
import uniffi.openteams_engine.WorkspaceView

/** Pictures from disk at the size they are drawn, decoded off the main thread and kept. */
object Images {
    private val cache = object : LruCache<String, Bitmap>(48 * 1024 * 1024) {
        override fun sizeOf(key: String, value: Bitmap) = value.allocationByteCount
    }

    fun cached(path: String, pixels: Int): Bitmap? = cache.get("$path@$pixels")

    suspend fun load(path: String, pixels: Int): Bitmap? = cached(path, pixels) ?: withContext(Dispatchers.IO) {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(path, bounds)
        if (bounds.outWidth <= 0) return@withContext null
        val sample = sampleSize(bounds.outWidth, bounds.outHeight, pixels)
        BitmapFactory.decodeFile(path, BitmapFactory.Options().apply { inSampleSize = sample })?.also { cache.put("$path@$pixels", it) }
    }

    /** Halves until the short side just covers `pixels`, and a long panorama stays within [MAX_PIXELS]. */
    internal fun sampleSize(width: Int, height: Int, pixels: Int): Int {
        var sample = 1
        while (minOf(width, height) / (sample * 2) >= pixels) sample *= 2
        while ((width / sample).toLong() * (height / sample) > MAX_PIXELS) sample *= 2
        return sample
    }

    /** 16 MB as ARGB, a third of the cache. */
    private const val MAX_PIXELS = 4_000_000L
}

/** A picture from disk, `placeholder` until it is there; one decoded before shows at once. */
@Composable
fun DiskImage(path: String?, size: Dp, modifier: Modifier = Modifier, placeholder: @Composable () -> Unit) {
    val pixels = with(LocalDensity.current) { size.roundToPx() }
    val image by produceState<ImageBitmap?>(path?.let { Images.cached(it, pixels)?.asImageBitmap() }, path, pixels) {
        // The state outlives a change of `path`: the last picture must not stay for the next one.
        value = path?.let { Images.cached(it, pixels)?.asImageBitmap() }
        if (value == null && path != null) value = Images.load(path, pixels)?.asImageBitmap()
    }
    Box(modifier) {
        val loaded = image
        if (loaded != null) Image(loaded, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.matchParentSize())
        else placeholder()
    }
}

fun rgb(color: UInt): Color = Color(0xFF000000.toInt() or color.toInt())

@Composable
fun Avatar(person: PersonView, size: Dp = 36.dp, modifier: Modifier = Modifier) {
    val shape = RoundedCornerShape(size * 0.28f)
    DiskImage(person.image, size, modifier.size(size).clip(shape)) {
        Box(
            Modifier.size(size).background(Brush.verticalGradient(listOf(rgb(person.color).copy(alpha = 0.85f), rgb(person.color)))),
            contentAlignment = Alignment.Center,
        ) {
            Text(person.initials, color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = (size.value * 0.4f).sp)
        }
    }
}

/** The dot that says whether someone is here, at the corner of their picture. */
@Composable
fun Presence(online: Boolean, size: Dp = 10.dp, modifier: Modifier = Modifier) {
    Box(
        modifier
            .offset(size * 0.25f, size * 0.25f)
            .size(size)
            .background(if (online) PresenceGreen else MaterialTheme.colorScheme.outlineVariant, CircleShape)
            .border(size * 0.2f, MaterialTheme.colorScheme.surface, CircleShape),
    )
}

@Composable
fun AvatarWithPresence(person: PersonView, size: Dp, dot: Dp = size * 0.38f) {
    Box {
        Avatar(person, size)
        Presence(person.online, dot, Modifier.align(Alignment.BottomEnd))
    }
}

@Composable
fun WorkspaceTile(workspace: WorkspaceView, size: Dp) {
    Box(
        Modifier.size(size).clip(RoundedCornerShape(size * 0.26f)).background(rgb(workspace.color)),
        contentAlignment = Alignment.Center,
    ) {
        Text(workspace.initials, color = Color.White, fontWeight = FontWeight.Bold, fontSize = (size.value * 0.38f).sp)
    }
}
