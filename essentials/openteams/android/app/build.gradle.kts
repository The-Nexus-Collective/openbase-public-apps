// OpenTeams for Android phones and tablets: Jetpack Compose on the same Rust engine as the
// desktop and iPhone apps (../../desktop/engine). `../build.sh` builds the engine for each ABI
// into src/main/jniLibs, generates its Kotlin bindings into src/main/java/uniffi, copies WebRTC's
// Java half to libs/libwebrtc.jar and sets:
//
//   OPENTEAMS_ANDROID_ID        application id (one.openbase.openteams)
//   OPENTEAMS_ANDROID_BUILD     version code; the version name stays as it is here
//   OPENBASE_ORIGIN             another server than openbase.one (empty: the default)
//   OPENTEAMS_ANDROID_FIREBASE_APP_ID, _API_KEY, _PROJECT_ID, _SENDER_ID
//                               the Firebase project OpenBase.one pushes through (FCM_SERVICE_ACCOUNT
//                               on the server); without them the app has no push
//   OPENTEAMS_ANDROID_KEYSTORE  upload keystore for release builds, with
//                               OPENTEAMS_ANDROID_KEYSTORE_PASSWORD, OPENTEAMS_ANDROID_KEY_ALIAS
//                               and OPENTEAMS_ANDROID_KEY_PASSWORD; without it a release is signed
//                               with the debug key, for trying it on a device
plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

fun env(name: String): String? = System.getenv(name)?.takeIf { it.isNotBlank() }

android {
    namespace = "one.openbase.openteams"
    compileSdk = 36

    sourceSets.named("main") {
        java.srcDir(rootProject.file(env("OPENBASE_DESKTOP_SDK") ?: "../../../desktop").resolve("android/src/main/kotlin"))
    }

    defaultConfig {
        applicationId = env("OPENTEAMS_ANDROID_ID") ?: "one.openbase.openteams"
        minSdk = 29
        targetSdk = 36
        versionCode = env("OPENTEAMS_ANDROID_BUILD")?.toInt() ?: 1
        versionName = "1.0"
        buildConfigField("String", "OPENBASE_ORIGIN", "\"${env("OPENBASE_ORIGIN") ?: ""}\"")
        for (field in listOf("APP_ID", "API_KEY", "PROJECT_ID", "SENDER_ID")) {
            buildConfigField("String", "FIREBASE_$field", "\"${env("OPENTEAMS_ANDROID_FIREBASE_$field") ?: ""}\"")
        }
        ndk { abiFilters += listOf("arm64-v8a", "x86_64") }
    }

    signingConfigs {
        create("upload") {
            val store = env("OPENTEAMS_ANDROID_KEYSTORE")
            if (store != null) {
                storeFile = file(store)
                storePassword = env("OPENTEAMS_ANDROID_KEYSTORE_PASSWORD")
                keyAlias = env("OPENTEAMS_ANDROID_KEY_ALIAS")
                keyPassword = env("OPENTEAMS_ANDROID_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = if (env("OPENTEAMS_ANDROID_KEYSTORE") != null) signingConfigs.getByName("upload") else signingConfigs.getByName("debug")
        }
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    packaging {
        // The engine is one library per ABI; keep it as built, it is already stripped.
        jniLibs.keepDebugSymbols += "**/libopenteams_engine.so"
    }

    androidResources {
        generateLocaleConfig = true
    }
}

kotlin {
    jvmToolchain(17)
}

dependencies {
    val compose = platform("androidx.compose:compose-bom:2025.12.01")
    implementation(compose)
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended:1.7.8")
    implementation("androidx.activity:activity-compose:1.11.0")
    implementation("androidx.core:core-ktx:1.17.0")
    implementation("androidx.browser:browser:1.9.0")
    implementation("androidx.lifecycle:lifecycle-process:2.9.4")
    implementation(platform("com.google.firebase:firebase-bom:34.6.0"))
    implementation("com.google.firebase:firebase-messaging")
    // Firebase brings an old Fragment, whose activity results the permission request cannot use.
    implementation("androidx.fragment:fragment:1.8.9")
    // The engine's Kotlin bindings call it through JNA.
    implementation("net.java.dev.jna:jna:5.17.0@aar")
    // WebRTC's Java half, which the engine's calls reach through JNI; build.sh puts it here.
    implementation(files("libs/libwebrtc.jar"))
    // The camera of a call, in frames for the engine.
    implementation("androidx.camera:camera-camera2:1.4.2")
    implementation("androidx.camera:camera-lifecycle:1.4.2")
    debugImplementation("androidx.compose.ui:ui-tooling")
}
