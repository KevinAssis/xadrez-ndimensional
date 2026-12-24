#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
serial=${1:?Informe o serial do emulador}
port=${2:-9222}
sdk=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Android/Sdk}}
tools="$sdk/build-tools/${XADREZ_ANDROID_BUILD_TOOLS:-36.0.0}"
platform="$sdk/platforms/android-36/android.jar"
keystore="$PWD/android/dist/elo-bench.keystore"
adb=("$sdk/platform-tools/adb" -s "$serial")
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work"/{classes,assets,dex}
cat > "$work/AndroidManifest.xml" <<'MANIFEST'
<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="org.xadrez.elobench">
  <uses-sdk android:minSdkVersion="26" android:targetSdkVersion="36"/>
  <application android:label="Bancada Elo">
    <activity android:name=".Bench" android:exported="true"/>
  </application>
</manifest>
MANIFEST
cat > "$work/Bench.java" <<'JAVA'
package org.xadrez.elobench;

import android.app.Activity;
import android.os.Bundle;
import android.view.WindowManager;
import android.webkit.WebView;

public class Bench extends Activity {
  @Override public void onCreate(Bundle state) {
    super.onCreate(state);
    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    WebView.setWebContentsDebuggingEnabled(true);
    WebView view = new WebView(this);
    view.getSettings().setJavaScriptEnabled(true);
    setContentView(view);
    view.loadUrl("file:///android_asset/elo.html");
  }
}
JAVA
cat > "$work/assets/elo.html" <<'HTML'
<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Bancada Elo</title>
<p>Bancada Elo do xadrez clássico</p>
<script src="worker-source.js"></script>
<script>
const url = URL.createObjectURL(new Blob([workerSource], {type: "text/javascript"}));
const workers = new Map();
window.elo = ([key, request]) => new Promise((resolve, reject) => {
  if (!workers.has(key)) workers.set(key, new Worker(url));
  const worker = workers.get(key);
  worker.onmessage = ({ data }) => resolve(data);
  worker.onerror = event => reject(new Error(event.message));
  worker.postMessage(request);
});
window.eloClose = key => {
  workers.get(key)?.terminate();
  workers.delete(key);
};
</script>
HTML
node_modules/.bin/esbuild bots/elo-android-worker.ts --bundle --platform=browser --outfile="$work/worker.js"
node -e 'process.stdout.write("const workerSource = " + JSON.stringify(require("node:fs").readFileSync(process.argv[1], "utf8")));' \
  "$work/worker.js" > "$work/assets/worker-source.js"
"$tools/aapt2" link -I "$platform" --manifest "$work/AndroidManifest.xml" -A "$work/assets" -o "$work/base.apk"
javac --release 11 -classpath "$platform" -d "$work/classes" "$work/Bench.java"
"$tools/d8" --min-api 26 --lib "$platform" --output "$work/dex" "$work/classes/org/xadrez/elobench/Bench.class"
jar --update --file "$work/base.apk" -C "$work/dex" classes.dex
"$tools/zipalign" -f 4 "$work/base.apk" "$work/aligned.apk"
if [[ ! -f "$keystore" ]]; then
  mkdir -p "$(dirname "$keystore")"
  keytool -genkeypair -keystore "$keystore" -storepass android -keypass android \
    -alias bench -dname 'CN=Bancada Elo' -keyalg RSA -keysize 2048 -validity 3650
fi
"$tools/apksigner" sign --ks "$keystore" --ks-pass pass:android --out "$work/elo.apk" "$work/aligned.apk"
"${adb[@]}" install -r --no-incremental "$work/elo.apk"
"${adb[@]}" shell am start -W -n org.xadrez.elobench/.Bench
pid=$("${adb[@]}" shell pidof org.xadrez.elobench)
"${adb[@]}" forward "tcp:$port" "localabstract:webview_devtools_remote_$pid"
