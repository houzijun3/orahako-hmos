# App-specific R8/ProGuard rules.
#
# Capacitor (@capacitor/android), native composition (:native-core),
# QuickJS (:native-platform), WorkManager, AndroidX, Material, OkHttp and GMS
# all ship their own consumer ProGuard rules; avoid blanket package-wide -keep
# rules here so R8 code shrinking and shrinkResources remain effective.

# === WebView / JS Interface ===
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

# === Native JNI methods ===
-keepclasseswithmembernames class * {
    native <methods>;
}

# === Preserve line numbers for release stack traces ===
-keepattributes SourceFile,LineNumberTable
