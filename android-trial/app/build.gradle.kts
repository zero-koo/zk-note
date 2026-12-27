plugins { id("com.android.application") }

val origin = providers.gradleProperty("origin").getOrElse("http://localhost:4195")

android {
    namespace = "app.zknote.trial"
    compileSdk = 36
    defaultConfig {
        applicationId = "app.zknote.trial"
        minSdk = 30
        targetSdk = 36
        versionCode = 1
        versionName = "trial"
        buildConfigField("String", "ORIGIN", "\"$origin\"")
    }
    buildFeatures { buildConfig = true }
}

dependencies {
    implementation("androidx.browser:browser:1.10.0")
    implementation("com.google.androidbrowserhelper:androidbrowserhelper:2.8.0")
}
