package one.openbase.mail

import android.content.Context
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.net.Uri
import android.provider.OpenableColumns
import java.io.File
import java.io.IOException
import java.util.Locale
import java.util.UUID
import one.openbase.credentials.KeystoreSecrets
import uniffi.openmail_engine.Config
import uniffi.openmail_engine.Engine
import uniffi.openmail_engine.NewFile
import uniffi.openmail_engine.SecretRead
import uniffi.openmail_engine.SecretStore
import uniffi.openmail_engine.setLanguage
import uniffi.openmail_engine.useSecretStore

/** Where the app keeps the engine's store, and how it starts it. */
object Host {
    /** Another server than openbase.one, from the build. */
    val origin: String? get() = BuildConfig.OPENBASE_ORIGIN.ifBlank { null }

    fun dataDir(context: Context, demo: Boolean): File =
        File(context.filesDir, if (demo) "OpenMail-Demo" else "OpenMail").apply { mkdirs() }

    /** The language the app's screens resolved to, so the engine's own words match them. */
    fun language(context: Context): String = context.getString(R.string.language)

    fun localized(context: Context, language: String?): Context {
        val locale = language?.let(Locale::forLanguageTag) ?: return context
        if (locale.language.isBlank()) return context
        return context.createConfigurationContext(Configuration(context.resources.configuration).apply { setLocale(locale) })
    }

    fun engine(context: Context, demo: Boolean): Engine {
        setLanguage(language(context))
        if (!demo) {
            val credentials = KeystoreSecrets(context, "openmail")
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

    /** Limits the bytes held by the composer and leaves room for MIME encoding. */
    const val attachmentBudget = 25_000_000L
    private const val maxPhotoEdge = 4096

    /** Stages a bounded copy for the engine. HEIC is converted to a portable JPEG. */
    fun adopt(context: Context, uri: Uri, demo: Boolean, limit: Long): Pair<NewFile, Long>? {
        if (limit <= 0) return null
        val resolver = context.contentResolver
        val dir = File(dataDir(context, demo), "incoming/${UUID.randomUUID()}")
        return runCatching {
            val type = resolver.getType(uri).orEmpty()
            val name = sanitized(context, displayName(context, uri) ?: uri.lastPathSegment ?: "")
            check(dir.mkdirs())
            val file = if (type == "image/heic" || type == "image/heif") {
                val jpeg = File(dir, name.substringBeforeLast('.') + ".jpg")
                val bitmap = ImageDecoder.decodeBitmap(ImageDecoder.createSource(resolver, uri)) { decoder, info, _ ->
                    val size = info.size
                    val edge = maxOf(size.width, size.height)
                    if (edge > maxPhotoEdge) {
                        decoder.setTargetSize(
                            maxOf(1, (size.width.toLong() * maxPhotoEdge / edge).toInt()),
                            maxOf(1, (size.height.toLong() * maxPhotoEdge / edge).toInt()),
                        )
                    }
                }
                try {
                    jpeg.outputStream().use { check(bitmap.compress(Bitmap.CompressFormat.JPEG, 90, it)) }
                } finally {
                    bitmap.recycle()
                }
                jpeg
            } else {
                val target = File(dir, name)
                val input = resolver.openInputStream(uri) ?: throw IOException("Attachment unavailable")
                input.use { stream ->
                    target.outputStream().use { output ->
                        val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
                        var remaining = limit
                        while (true) {
                            val count = stream.read(buffer)
                            if (count < 0) break
                            if (count > remaining) throw IOException("Attachment exceeds remaining budget")
                            output.write(buffer, 0, count)
                            remaining -= count
                        }
                    }
                }
                target
            }
            val size = file.length()
            check(size <= limit)
            NewFile(file.path, file.name) to size
        }.onFailure { dir.deleteRecursively() }.getOrNull()
    }

    private fun displayName(context: Context, uri: Uri): String? =
        context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
            if (c.moveToFirst()) c.getString(0) else null
        }

    private fun sanitized(context: Context, name: String): String {
        val cleaned = name.replace('/', '-').trim()
        return cleaned.takeUnless { it.isEmpty() || it == "." || it == ".." } ?: context.getString(R.string.file)
    }
}
