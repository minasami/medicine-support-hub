# R8 rules for the Medicine Support Hub release build.
#
# Most dependencies ship their own consumer rules, which R8 applies
# automatically and which we rely on rather than duplicating:
#   - Capacitor (@capacitor/android): keeps @CapacitorPlugin classes, their
#     @PluginMethod/@PermissionCallback/@ActivityCallback methods, every
#     com.getcapacitor.Plugin subclass and Cordova plugin classes.
#   - Google Mobile Ads, UMP, Firebase Messaging, ML Kit, AndroidX,
#     RevenueCat (purchases, purchases-admob), OkHttp, kotlinx-coroutines.
# The rules below cover reflection those consumer rules don't, plus
# belt-and-braces for code paths reached only from JavaScript.
# Do NOT add blanket "-keep class **" or "-dontobfuscate": that defeats R8.

# ---- Readable crash stacks (deobfuscated with mapping.txt) -----------------
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile
# Generics / annotations / inner classes are read reflectively (Capacitor
# annotation lookups, Gson TypeToken).
-keepattributes Signature,*Annotation*,InnerClasses,EnclosingMethod

# ---- Capacitor --------------------------------------------------------------
# Plugin metadata is read at runtime via Class.getAnnotation(), so the
# annotation types themselves must survive.
-keep @interface com.getcapacitor.annotation.**
-keep @interface com.getcapacitor.PluginMethod
-keep @interface com.getcapacitor.NativePlugin
# App plugin registered via registerPlugin(HubAdsPlugin::class.java); also
# covered by Capacitor's consumer rules, kept explicitly so it can't regress.
-keep class com.medicinesupporthub.app.HubAdsPlugin { *; }
# JS -> native bridge entry point (MessageHandler.postMessage etc.).
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
# Used by the instrumented startup test (StartupSmokeTest), which runs against
# the release build type in CI: MainActivity.getBridge().getWebView().
-keepclassmembers class com.getcapacitor.BridgeActivity {
    public com.getcapacitor.Bridge getBridge();
}
-keepclassmembers class com.getcapacitor.Bridge {
    public android.webkit.WebView getWebView();
}

# ---- Appwrite Android SDK (Gson 2.10.1, which ships no R8 rules) -----------
# Gson TypeToken subclasses need their generic signature.
-keep,allowobfuscation,allowshrinking class com.google.gson.reflect.TypeToken
-keep,allowobfuscation,allowshrinking class * extends com.google.gson.reflect.TypeToken
# Fields mapped by @SerializedName may be renamed, but must not be removed.
-keepclassmembers,allowobfuscation class * {
    @com.google.gson.annotations.SerializedName <fields>;
}
# Appwrite response models / enums are (de)serialized reflectively.
-keep class io.appwrite.models.** { <fields>; <init>(...); }
-keep enum io.appwrite.enums.** { *; }
-dontwarn com.google.gson.**

# ---- Instrumented-test support (CI runs StartupSmokeTest on this build) -----
# The androidTest APK omits dependencies the app already ships and resolves
# them from the app ClassLoader. R8 strips what the app itself doesn't call,
# so keep the classes AndroidJUnitRunner / ActivityScenario need. Tiny surface.
-keep class androidx.tracing.** { *; }
-keep class androidx.lifecycle.Lifecycle$State { *; }
-keep class kotlin.LazyKt { *; }
-keep class kotlin.LazyKt__** { *; }
-keep class kotlin.Result { *; }
-keep class kotlin.ResultKt { *; }
-keep class kotlin.coroutines.** { *; }
-keep class kotlin.jvm.internal.** { *; }
