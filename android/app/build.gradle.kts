plugins { id("com.android.application") }

/**
 * The name the 사용자's phones know the app by, for good. It is given only to an app that is asked for as the real one, by
 * release.sh: until it is registered no phone may see it (ADR-0057). Any other is an app beside that.
 */
val packageName = "dev.zerokoo.zknote"
val isReal = providers.gradleProperty("real").isPresent
val origin = providers.gradleProperty("origin").getOrElse("https://zk-note.vercel.app")

android {
    namespace = "dev.zerokoo.zknote"
    compileSdk = 36

    defaultConfig {
        applicationId = if (isReal) packageName else "$packageName.trial"
        minSdk = 31
        targetSdk = 36
        versionCode = providers.gradleProperty("versionCode").getOrElse("1").toInt()
        versionName = versionCode.toString()
        buildConfigField("String", "ORIGIN", "\"$origin\"")
        manifestPlaceholders["host"] = uri(origin).host
        resValue("string", "app_name", if (isReal) "ZK-Note" else "ZK-Note 시험")
        resValue(
            "string",
            "asset_statements",
            """[{\"relation\":[\"delegate_permission/common.handle_all_urls\"],\"target\":{\"namespace\":\"web\",\"site\":\"$origin\"}}]""",
        )
    }

    buildFeatures {
        buildConfig = true
        resValues = true
    }
}

/** What the web app has already: its font, from a package that `pnpm install` brings, and the icons of its shortcuts. */
abstract class TakeFromWeb : DefaultTask() {
    @get:InputDirectory
    abstract val fonts: DirectoryProperty

    @get:InputFiles
    abstract val icons: ConfigurableFileCollection

    @get:OutputDirectory
    abstract val into: DirectoryProperty

    @TaskAction
    fun take() {
        val font = into.dir("font").get().asFile.apply { mkdirs() }
        for ((name, weight) in listOf("pretendard" to "Regular", "pretendard_semibold" to "SemiBold")) {
            fonts.file("Pretendard-$weight.otf").get().asFile.copyTo(font.resolve("$name.otf"), overwrite = true)
        }
        val drawable = into.dir("drawable-xxxhdpi").get().asFile.apply { mkdirs() }
        for (icon in icons) {
            icon.copyTo(drawable.resolve(icon.name.replace("-192", "").replace("-", "_")), overwrite = true)
        }
    }
}

val takeFromWeb = tasks.register<TakeFromWeb>("takeFromWeb") {
    fonts = rootDir.resolve("../node_modules/pretendard/dist/public/static")
    icons.from(listOf("note", "task", "daily").map { rootDir.resolve("../public/shortcut-$it-192.png") })
}

androidComponents.onVariants { it.sources.res?.addGeneratedSourceDirectory(takeFromWeb, TakeFromWeb::into) }

dependencies {
    implementation("androidx.browser:browser:1.10.0")
    implementation("com.google.androidbrowserhelper:androidbrowserhelper:2.8.0")
    testImplementation("junit:junit:4.13.2")
    // Android's own is only a stub outside a phone.
    testImplementation("org.json:json:20250517")
}
