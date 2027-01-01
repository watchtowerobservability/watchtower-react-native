// React Native bridge to the native Android SDK (sdks/android, mirrored as watchtower-android).
plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "dev.watchtower.rn"
    compileSdk = 34
    defaultConfig { minSdk = 24 }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    // Wear OS relay receiver: opt in with -Pwatchtower.watch=true (needs Google Play services, so not for Android TV builds); the app declares the service, see docs/product/sdk/watch-relay.md.
    if (project.findProperty("watchtower.watch") == "true") {
        sourceSets.getByName("main").java.srcDir("src/watch/kotlin")
    }
}

repositories { mavenCentral() }

dependencies {
    implementation("com.facebook.react:react-android")
    implementation("io.github.watchtowerobservability:watchtower-android:0.1.2")
    if (project.findProperty("watchtower.watch") == "true") implementation("com.google.android.gms:play-services-wearable:18.2.0")
}
