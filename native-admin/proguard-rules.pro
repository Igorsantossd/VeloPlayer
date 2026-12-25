# VP Admin APK — R8 / ProGuard Obfuscation & Protection Rules

-repackageclasses 'vpa'
-allowaccessmodification
-optimizationpasses 3

# Remove debug logging calls from production bytecode
-assumenosideeffects class android.util.Log {
    public static int v(...);
    public static int d(...);
    public static int i(...);
    public static boolean isLoggable(java.lang.String, int);
}

# Preserve Capacitor bridge entry points
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod
-keep class com.getcapacitor.** { *; }
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keepclassmembers class * extends com.getcapacitor.Plugin {
    @com.getcapacitor.PluginMethod public void *(com.getcapacitor.PluginCall);
}

# Preserve standalone Admin Activity
-keep public class br.vpmanager.admin.MainActivity { public *; }
-keep public class br.vpmanager.admin.BuildConfig { *; }

-dontwarn com.google.errorprone.**
-dontwarn org.checkerframework.**
-dontwarn javax.annotation.**
