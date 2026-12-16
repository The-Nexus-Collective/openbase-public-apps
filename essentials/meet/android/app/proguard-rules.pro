# The engine's bindings reach Rust through JNA, which finds its structures and callbacks by
# reflection.
-dontwarn java.awt.*
-keep class com.sun.jna.** { *; }
-keepclassmembers class * extends com.sun.jna.** { public *; }
-keep class uniffi.** { *; }

# WebRTC's native half finds its Java classes and their members by name (webrtc and jni_zero).
-keep class livekit.org.** { *; }
-dontwarn livekit.org.**
