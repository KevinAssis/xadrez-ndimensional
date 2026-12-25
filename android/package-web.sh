#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
frontend=$(cd "$1" && pwd)
version_file="$frontend/android-web.sha256"
(
  cd "$frontend"
  find . -type f ! -name android-web.sha256 ! -name android-web.jar ! -name android-web.release -print0 |
    LC_ALL=C sort -z | xargs -0 sha256sum | sha256sum | cut -d ' ' -f1
) > "$version_file"

# Preserva a ordem dos commits da main e diferencia builds do mesmo commit.
printf '%d%010d %s\n' "$(git rev-list --count HEAD)" "$(date +%s)" "$(cat "$version_file")" > "$frontend/android-web.release"

if [[ $# -eq 1 ]]; then exit 0; fi
out=$(cd "$2" && pwd)
keystore=${XADREZ_ANDROID_KEYSTORE:-"$PWD/dist/debug.keystore"}
export XADREZ_ANDROID_SIGN_PASSWORD=${XADREZ_ANDROID_SIGN_PASSWORD:-android}
temp=$(mktemp -d)
trap 'rm -rf "$temp"' EXIT
# A mesma chave do APK assina todos os arquivos servidos à WebView.
jar --create --no-manifest --file "$temp/android-web.jar" -C "$frontend" .
jarsigner -keystore "$keystore" -storepass:env XADREZ_ANDROID_SIGN_PASSWORD \
  "$temp/android-web.jar" "${XADREZ_ANDROID_KEY_ALIAS:-androiddebugkey}"
jarsigner -verify "$temp/android-web.jar" >/dev/null
install -m 644 "$temp/android-web.jar" "$out/android-web.jar"
if [[ "$frontend" != "$out" ]]; then install -m 644 "$version_file" "$out/android-web.sha256"; fi
if [[ "$frontend" != "$out" ]]; then install -m 644 "$frontend/android-web.release" "$out/android-web.release"; fi
