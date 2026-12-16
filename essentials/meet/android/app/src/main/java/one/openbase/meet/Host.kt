package one.openbase.meet

import android.content.Context
import android.content.res.Configuration
import java.io.File
import java.util.Locale
import livekit.org.webrtc.ContextUtils
import one.openbase.credentials.KeystoreSecrets
import uniffi.openmeet_engine.Config
import uniffi.openmeet_engine.Engine
import uniffi.openmeet_engine.SecretRead
import uniffi.openmeet_engine.SecretStore
import uniffi.openmeet_engine.setLanguage
import uniffi.openmeet_engine.useSecretStore

/** Where the app keeps the engine's store, and how it starts it. */
object Host {
    /** Another server than openbase.one, from the build. */
    val origin: String? get() = BuildConfig.OPENBASE_ORIGIN.ifBlank { null }

    fun dataDir(context: Context, demo: Boolean): File =
        File(context.filesDir, if (demo) "Meet-Demo" else "Meet").apply { mkdirs() }

    /** The language the app's screens resolved to, so the engine's own words match them. */
    fun language(context: Context): String = context.getString(R.string.language)

    /** The app's resources in the account's language; none keeps the phone's. */
    fun localized(context: Context, language: String?): Context {
        val locale = language?.let(Locale::forLanguageTag) ?: return context
        if (locale.language.isBlank()) return context
        return context.createConfigurationContext(Configuration(context.resources.configuration).apply { setLocale(locale) })
    }

    fun engine(context: Context, demo: Boolean): Engine {
        // Loaded by Java before JNA opens it, so WebRTC gets the Java VM (`JNI_OnLoad`) and its
        // Java half finds its native methods; then WebRTC gets the app for the sound.
        System.loadLibrary("openmeet_engine")
        ContextUtils.initialize(context.applicationContext)
        setLanguage(language(context))
        if (!demo) {
            val credentials = KeystoreSecrets(context, "meet")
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
