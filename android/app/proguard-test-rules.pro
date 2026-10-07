# Applied only to the instrumented test APK (androidTest) when the tested
# build type is minified. The test APK is processed with the app's mapping so
# references to obfuscated app classes resolve; keep the test code itself.
-keep class com.medicinesupporthub.app.StartupSmokeTest { *; }
-keep class androidx.test.** { *; }
-keep class org.junit.** { *; }
-keep class junit.** { *; }
-keep class org.hamcrest.** { *; }
-dontwarn androidx.test.**
-dontwarn org.junit.**
-dontwarn junit.**
-dontwarn org.hamcrest.**
