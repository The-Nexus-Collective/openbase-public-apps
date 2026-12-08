# The engine's bindings reach Rust through JNA, which finds its structures and callbacks by
# reflection.
-dontwarn java.awt.*
-keep class com.sun.jna.** { *; }
-keepclassmembers class * extends com.sun.jna.** { public *; }
-keep class uniffi.** { *; }

# The mail page's script calls the reader through this bridge, by name.
-keepclassmembers class one.openbase.mail.ui.PageBridge { @android.webkit.JavascriptInterface <methods>; }
