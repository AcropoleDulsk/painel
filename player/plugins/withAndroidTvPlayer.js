const { AndroidConfig, withAndroidManifest, withAndroidStyles, withDangerousMod, withMainActivity, withMainApplication } = require("expo/config-plugins");
const fs = require("node:fs");
const path = require("node:path");

const launchBackground = "#070B13";

const moduleSource = `package com.korely.paineldigitalplayer

import android.os.SystemClock
import android.util.Log
import android.net.Uri
import android.content.pm.ActivityInfo
import java.io.File
import java.lang.ref.WeakReference
import java.security.MessageDigest
import java.util.concurrent.Executors
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule

class PlayerSystemModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  init { activeContext = WeakReference(context) }
  override fun getName() = "PlayerSystem"
  @ReactMethod fun exitApp() { reactApplicationContext.currentActivity?.finishAndRemoveTask() }
  @ReactMethod fun setPlayerOrientation(orientation: String, promise: Promise) {
    Log.i("PlayerOrientation", "ORIENTATION_RECEIVED orientation=\$orientation")
    val requested = when (orientation) {
      "landscape" -> ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
      "landscape-inverted" -> ActivityInfo.SCREEN_ORIENTATION_REVERSE_LANDSCAPE
      "portrait" -> ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
      "portrait-inverted" -> ActivityInfo.SCREEN_ORIENTATION_REVERSE_PORTRAIT
      "unspecified" -> ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
      else -> { promise.reject("INVALID_ORIENTATION", "Orientação inválida: \$orientation"); return }
    }
    val activity = reactApplicationContext.currentActivity
    if (activity == null) promise.reject("ACTIVITY_UNAVAILABLE", "Activity indisponível")
    else activity.runOnUiThread {
      if (activity.requestedOrientation != requested) activity.requestedOrientation = requested
      Log.i("PlayerOrientation", "ORIENTATION_APPLIED orientation=\$orientation requested=\$requested")
      promise.resolve(null)
    }
  }
  @ReactMethod fun coldStartCheckpoint(label: String, promise: Promise) {
    val elapsed = SystemClock.elapsedRealtime() - MainActivity.launchElapsedRealtime.toLong()
    Log.i("PlayerColdStart", "$label=$elapsed ms")
    promise.resolve(elapsed.toDouble())
  }
  @ReactMethod fun sha256File(uri: String, promise: Promise) {
    hashExecutor.execute {
      try {
        val path = if (uri.startsWith("file://")) Uri.parse(uri).path else uri
        require(!path.isNullOrBlank()) { "URI de mídia inválida" }
        val digest = MessageDigest.getInstance("SHA-256")
        File(path).inputStream().buffered(1024 * 1024).use { input ->
          val buffer = ByteArray(1024 * 1024)
          while (true) {
            val count = input.read(buffer)
            if (count < 0) break
            digest.update(buffer, 0, count)
          }
        }
        promise.resolve(digest.digest().joinToString("") { "%02x".format(it) })
      } catch (error: Throwable) {
        promise.reject("SHA256_FILE_FAILED", error.message, error)
      }
    }
  }
  override fun invalidate() {
    if (activeContext?.get() === reactApplicationContext) activeContext = null
    super.invalidate()
  }
  companion object {
    private val hashExecutor = Executors.newFixedThreadPool(2) { runnable ->
      Thread(runnable, "player-sha256").apply { priority = Thread.NORM_PRIORITY - 1 }
    }
    private var activeContext: WeakReference<ReactApplicationContext>? = null
    fun emitHardwareBack(): Boolean {
      val context = activeContext?.get() ?: return false
      if (!context.hasActiveReactInstance()) return false
      context
        .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
        .emit("playerHardwareBack", null)
      return true
    }
  }
}
`;
const packageSource = `package com.korely.paineldigitalplayer

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

class PlayerSystemPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> = listOf(PlayerSystemModule(reactContext))
  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}
`;

function withTvManifest(config) {
  return withAndroidManifest(config, (result) => {
    const manifest = result.modResults.manifest;
    manifest["uses-feature"] = manifest["uses-feature"] || [];
    for (const [name, required] of [["android.hardware.touchscreen", "false"], ["android.software.leanback", "false"]]) {
      if (!manifest["uses-feature"].some((feature) => feature.$["android:name"] === name))
        manifest["uses-feature"].push({ $: { "android:name": name, "android:required": required } });
    }
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(result.modResults);
    application.$["android:banner"] = "@drawable/tv_banner";
    // A restored v1 AsyncStorage record can route a reinstall into retired UI.
    // Runtime persistence is preserved; uninstall/reinstall starts cleanly.
    application.$["android:allowBackup"] = "false";
    application.$["android:enableOnBackInvokedCallback"] = "false";
    const activity = AndroidConfig.Manifest.getMainActivityOrThrow(result.modResults);
    const filter = activity["intent-filter"].find((item) => item.category?.some((category) => category.$["android:name"] === "android.intent.category.LAUNCHER"));
    if (filter && !filter.category.some((category) => category.$["android:name"] === "android.intent.category.LEANBACK_LAUNCHER"))
      filter.category.push({ $: { "android:name": "android.intent.category.LEANBACK_LAUNCHER" } });
    return result;
  });
}

module.exports = function withAndroidTvPlayer(config) {
  config = withTvManifest(config);
  config = withMainApplication(config, (result) => {
    if (!result.modResults.contents.includes("add(PlayerSystemPackage())"))
      result.modResults.contents = result.modResults.contents.replace("PackageList(this).packages.apply {", "PackageList(this).packages.apply {\n              add(PlayerSystemPackage())");
    return result;
  });
  config = withMainActivity(config, (result) => {
    let source = result.modResults.contents;
    for (const statement of [
      "import android.os.SystemClock",
      "import android.util.Log",
      "import android.view.KeyEvent",
      "import androidx.activity.OnBackPressedCallback",
    ]) {
      if (!source.includes(statement))
        source = source.replace("import android.os.Bundle", `import android.os.Bundle\n${statement}`);
    }
    if (!source.includes("launchElapsedRealtime")) {
      source = source.replace("class MainActivity : ReactActivity() {", "class MainActivity : ReactActivity() {\n  companion object { @JvmField var launchElapsedRealtime: Double = 0.0 }");
      source = source.replace("override fun onCreate(savedInstanceState: Bundle?) {", "override fun onCreate(savedInstanceState: Bundle?) {\n    launchElapsedRealtime = SystemClock.elapsedRealtime().toDouble()");
    }
    if (!source.includes("onBackPressedDispatcher.addCallback"))
      source = source.replace("    super.onCreate(null)", `    super.onCreate(null)
    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() = handlePlayerHardwareBack("ON_BACK_PRESSED_DISPATCHER")
    })`);
    const guardedBackFallback = `  private fun handlePlayerHardwareBack(source: String) {
    Log.i("PlayerBack", "source=$source")
    PlayerSystemModule.emitHardwareBack()
  }

  override fun dispatchKeyEvent(event: KeyEvent): Boolean {
    Log.i(
      "PlayerRemoteKey",
      "keyCode=\${event.keyCode} action=\${event.action} scanCode=\${event.scanCode} deviceId=\${event.deviceId} source=\${event.source}",
    )
    val source = when (event.keyCode) {
      KeyEvent.KEYCODE_BACK -> "KEYCODE_BACK"
      KeyEvent.KEYCODE_ESCAPE -> "KEYCODE_ESCAPE"
      else -> null
    }
    if (source != null) {
      if (event.action == KeyEvent.ACTION_UP && event.repeatCount == 0)
        handlePlayerHardwareBack(source)
      return true
    }
    return super.dispatchKeyEvent(event)
  }

  override fun invokeDefaultOnBackPressed() {
    handlePlayerHardwareBack("ON_BACK_PRESSED_DISPATCHER")
  }

}`;
    source = source.replace(
      /  \/\*\*\n    \* Align the back button behavior[\s\S]*?  \*\/\n(?=  override fun invokeDefaultOnBackPressed)/,
      "  /** Hardware Back is intercepted and never delegated to Android defaults. */\n",
    );
    if (source.includes("private fun handlePlayerHardwareBack(source: String)")) {
      result.modResults.contents = source;
      return result;
    }
    const backFallbackPattern = /  override fun invokeDefaultOnBackPressed\(\) \{[\s\S]*?\n  \}\s*\n\}\s*$/;
    if (!backFallbackPattern.test(source))
      throw new Error("withAndroidTvPlayer: MainActivity back fallback was not replaced");
    result.modResults.contents = source.replace(backFallbackPattern, guardedBackFallback);
    return result;
  });
  config = withAndroidStyles(config, (result) => {
    for (const [parent, name] of [
      [{ name: "AppTheme" }, "android:windowBackground"],
      [{ name: "AppTheme" }, "android:statusBarColor"],
      [{ name: "Theme.App.SplashScreen" }, "android:windowBackground"],
    ]) {
      result.modResults = AndroidConfig.Styles.assignStylesValue(result.modResults, {
        add: true,
        parent,
        name,
        value: launchBackground,
      });
    }
    return result;
  });
  return withDangerousMod(config, ["android", async (result) => {
    const javaDir = path.join(result.modRequest.platformProjectRoot, "app/src/main/java/com/korely/paineldigitalplayer");
    const bannerDir = path.join(result.modRequest.platformProjectRoot, "app/src/main/res/drawable-xhdpi");
    fs.mkdirSync(javaDir, { recursive: true });
    fs.mkdirSync(bannerDir, { recursive: true });
    fs.writeFileSync(path.join(javaDir, "PlayerSystemModule.kt"), moduleSource);
    fs.writeFileSync(path.join(javaDir, "PlayerSystemPackage.kt"), packageSource);
    fs.copyFileSync(path.join(result.modRequest.projectRoot, "assets/tv-banner.png"), path.join(bannerDir, "tv_banner.png"));

    // Expo's legacy Android splash generator creates a layer-list containing
    // splashscreen_logo. Keep the Android starting window intentionally solid.
    const resDir = path.join(result.modRequest.platformProjectRoot, "app/src/main/res");
    for (const directory of fs.readdirSync(resDir, { withFileTypes: true })) {
      if (!directory.isDirectory() || !directory.name.startsWith("drawable")) continue;
      const drawableDir = path.join(resDir, directory.name);
      for (const file of fs.readdirSync(drawableDir)) {
        if (file.startsWith("splashscreen_logo.") || file.startsWith("ic_launcher_background."))
          fs.rmSync(path.join(drawableDir, file));
      }
    }
    return result;
  }]);
};
