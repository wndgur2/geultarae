plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    namespace = "cloud.samlee.yeobaek"
    compileSdk { version = release(37) { minorApiLevel = 1 } }
    ndkVersion = "29.0.14206865"

    defaultConfig {
        applicationId = "cloud.samlee.yeobaek"
        minSdk = 28
        targetSdk = 37
        versionCode = 1
        versionName = "0.1.0"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        ndk { abiFilters += engineAbis }
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard.pro")
        }
    }
    sourceSets["main"].assets.directories.add("../../../public/art")
}

dependencies {
    implementation(platform("androidx.compose:compose-bom:2026.12.00"))
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended:1.7.8")
    implementation("androidx.activity:activity-compose:1.13.0")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.11.1")
    implementation("net.java.dev.jna:jna:5.19.1@aar")
    androidTestImplementation(platform("androidx.compose:compose-bom:2026.12.00"))
    androidTestImplementation("androidx.compose.ui:ui-test-junit4")
    androidTestImplementation("androidx.test:runner:1.7.0")
    debugImplementation("androidx.compose.ui:ui-test-manifest")
}

/** -Pabis=x86_64 builds only for the emulator. */
val engineAbis: List<String>
    get() = (findProperty("abis") as String? ?: "arm64-v8a,x86_64").split(",")

abstract class BuildEngine @Inject constructor(private val exec: ExecOperations) : DefaultTask() {
    @get:Internal abstract val workspace: DirectoryProperty
    @get:Input abstract val abis: ListProperty<String>
    @get:Internal abstract val ndk: DirectoryProperty
    @get:OutputDirectory abstract val libraries: DirectoryProperty
    @get:OutputDirectory abstract val bindings: DirectoryProperty

    @TaskAction
    fun build() {
        exec.exec {
            workingDir(workspace)
            environment("NDK", ndk.get().asFile.path)
            commandLine(
                listOf("bash", "android/build-engine.sh", libraries.get().asFile.path, bindings.get().asFile.path) +
                    abis.get(),
            )
        }
    }
}

androidComponents {
    // Cargo decides what is out of date, so this always runs.
    val engine = tasks.register<BuildEngine>("buildEngine") {
        workspace = layout.projectDirectory.dir("../..")
        abis = engineAbis
        ndk = sdkComponents.ndkDirectory
        outputs.upToDateWhen { false }
    }
    onVariants { variant ->
        variant.sources.jniLibs?.addGeneratedSourceDirectory(engine, BuildEngine::libraries)
        variant.sources.kotlin?.addGeneratedSourceDirectory(engine, BuildEngine::bindings)
    }
}
