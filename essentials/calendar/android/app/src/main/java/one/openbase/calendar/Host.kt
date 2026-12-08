package one.openbase.calendar

import android.content.Context
import java.io.File
import one.openbase.credentials.KeystoreSecrets
import uniffi.calendar_engine.Config
import uniffi.calendar_engine.Engine
import uniffi.calendar_engine.SecretRead
import uniffi.calendar_engine.SecretStore
import uniffi.calendar_engine.setLanguage
import uniffi.calendar_engine.useSecretStore

/** Where the app keeps the engine's store, and how it starts it. */
object Host {
    /** Another server than openbase.one, from the build. */
    val origin: String? get() = BuildConfig.OPENBASE_ORIGIN.ifBlank { null }

    fun dataDir(context: Context, demo: Boolean): File {
        val dir = File(context.filesDir, if (demo) "Calendar-Demo" else "Calendar")
        val legacy = File(context.filesDir, if (demo) "OpenCal-Demo" else "OpenCal")
        return if (!dir.exists() && legacy.isDirectory) legacy else dir.apply { mkdirs() }
    }

    /** The language the app's screens resolved to, so the engine's own words match them. */
    fun language(context: Context): String = context.getString(R.string.language)

    fun engine(context: Context, demo: Boolean): Engine {
        setLanguage(language(context))
        if (!demo) {
            val credentials = KeystoreSecrets(context, "calendar", legacyNamespace = "opencal")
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
}
