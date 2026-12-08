package one.openbase.openteams

import android.content.Context
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.net.Uri
import android.provider.OpenableColumns
import java.io.File
import java.util.UUID
import livekit.org.webrtc.ContextUtils
import one.openbase.credentials.KeystoreSecrets
import uniffi.openteams_engine.Config
import uniffi.openteams_engine.Engine
import uniffi.openteams_engine.NewFile
import uniffi.openteams_engine.SecretRead
import uniffi.openteams_engine.SecretStore
import uniffi.openteams_engine.setLanguage
import uniffi.openteams_engine.useSecretStore

/** Where the app keeps the engine's store, and how it starts it. */
object Host {
    /** Another server than openbase.one, from the build. */
    val origin: String? get() = BuildConfig.OPENBASE_ORIGIN.ifBlank { null }

    fun dataDir(context: Context, demo: Boolean): File =
        File(context.filesDir, if (demo) "OpenTeams-Demo" else "OpenTeams").apply { mkdirs() }

    /** The language the app's screens resolved to, so the engine's own words match them. */
    fun language(context: Context): String = context.getString(R.string.language)

    fun engine(context: Context, demo: Boolean): Engine {
        // Loaded by Java before JNA opens it, so WebRTC gets the Java VM (`JNI_OnLoad`) and its
        // Java half finds its native methods; then WebRTC gets the app for the sound.
        System.loadLibrary("openteams_engine")
        ContextUtils.initialize(context.applicationContext)
        setLanguage(language(context))
        if (!demo) {
            val credentials = KeystoreSecrets(context, "openteams")
            useSecretStore(object : SecretStore {
                override fun read(key: String): SecretRead {
                    val entry = credentials.read(key)
                    return SecretRead(entry.getOrNull(), entry.isSuccess)
                }

                override fun write(key: String, value: String?): Boolean = credentials.write(key, value)
            })
        }
        return Engine(Config(dataDir(context, demo).path, demo, origin))
    }

    /**
     * Copies what the person picked or shared into a folder of its own for the engine, which
     * moves it into its outbox. A picture other apps and browsers cannot show (HEIC) becomes a
     * JPEG on the way.
     */
    fun adopt(context: Context, uri: Uri, demo: Boolean): NewFile? = runCatching {
        val resolver = context.contentResolver
        val type = resolver.getType(uri).orEmpty()
        var name = sanitized(context, displayName(context, uri) ?: uri.lastPathSegment ?: "")
        val dir = File(dataDir(context, demo), "incoming/${UUID.randomUUID()}").apply { mkdirs() }
        if (type == "image/heic" || type == "image/heif") {
            name = name.substringBeforeLast('.') + ".jpg"
            val bitmap = ImageDecoder.decodeBitmap(ImageDecoder.createSource(resolver, uri))
            File(dir, name).outputStream().use { bitmap.compress(Bitmap.CompressFormat.JPEG, 90, it) }
        } else {
            resolver.openInputStream(uri)?.use { input -> File(dir, name).outputStream().use { input.copyTo(it) } } ?: return null
        }
        NewFile(File(dir, name).path, name)
    }.getOrNull()

    private fun displayName(context: Context, uri: Uri): String? =
        context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
            if (c.moveToFirst()) c.getString(0) else null
        }

    private fun sanitized(context: Context, name: String): String {
        val cleaned = name.replace('/', '-').trim()
        return cleaned.ifEmpty { context.getString(R.string.file) }
    }
}
