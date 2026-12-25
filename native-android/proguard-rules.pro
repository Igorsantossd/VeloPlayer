# VeloPlayer Client APK — R8 / ProGuard Obfuscation & Protection Rules

-repackageclasses 'vp'
-allowaccessmodification
-optimizationpasses 3
-optimizations !code/simplification/arithmetic,!code/simplification/cast,!field/*,!class/merging/*

# Remove debug logging calls from production bytecode
-assumenosideeffects class android.util.Log {
    public static int v(...);
    public static int d(...);
    public static int i(...);
    public static boolean isLoggable(java.lang.String, int);
}

# Preserve Capacitor bridge & plugin reflection entry points
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod
-keep class com.getcapacitor.** { *; }
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keepclassmembers class * extends com.getcapacitor.Plugin {
    @com.getcapacitor.PluginMethod public void *(com.getcapacitor.PluginCall);
}

# Preserve Android Activity & FileProvider entry points declared in AndroidManifest.xml
-keep public class com.veloplayer.app.MainActivity { public *; }
-keep public class com.veloplayer.app.NativePlayerActivity { public *; }
-keep public class com.veloplayer.app.UpdateFileProvider { public *; }
-keep public class com.veloplayer.app.NativePlayerPlugin {
    @com.getcapacitor.PluginMethod public *;
}
-keep public class com.veloplayer.app.BuildConfig { *; }

# AndroidX Media3 / ExoPlayer reflection safety
-keep class androidx.media3.** { *; }
-dontwarn androidx.media3.**
-dontwarn com.google.errorprone.**
-dontwarn org.checkerframework.**
-dontwarn javax.annotation.**
