#!/bin/bash
# Windows(Git Bash) 版构建脚本：与 build.sh 等价。
# 差异：zip 改用 python，d8/apksigner 直接调用其 jar（避免 .bat 与路径转换问题）。
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$DIR/.." && pwd)"

# SDK 查找顺序：ANDROID_SDK_ROOT → ANDROID_HOME → 常见安装位置
SDK="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-}}"
if [ -z "$SDK" ]; then
  for candidate in "$LOCALAPPDATA/Android/Sdk" "/c/Android/Sdk" "$HOME/Android/Sdk"; do
    if [ -d "$candidate" ]; then SDK="$candidate"; break; fi
  done
fi
if [ -z "$SDK" ] || [ ! -d "$SDK" ]; then
  echo "未找到 Android SDK：请设置 ANDROID_SDK_ROOT 指向 SDK 目录（需含 build-tools 与 platforms/android-30）" >&2
  exit 1
fi
if [ -z "${JAVA_HOME:-}" ] && ! command -v javac >/dev/null 2>&1; then
  echo "未找到 JDK：请设置 JAVA_HOME 或把 javac 加入 PATH（JDK 11+）" >&2
  exit 1
fi
if [ -n "${JAVA_HOME:-}" ]; then
  export PATH="$JAVA_HOME/bin:$PATH"
fi

BT="$SDK/build-tools/30.0.3"
PLAT="$SDK/platforms/android-30/android.jar"
PY="${PYTHON_BIN:-python}"

BUILD="$DIR/build"
OUT_DIR="$ROOT/dist"
rm -rf "$BUILD"
mkdir -p "$BUILD/res_compiled" "$BUILD/obj" "$BUILD/dex" "$BUILD/gen" "$OUT_DIR"

"$BT/aapt2.exe" compile --dir "$DIR/res" -o "$BUILD/res_compiled/res.zip"

"$BT/aapt2.exe" link \
  --manifest "$DIR/AndroidManifest.xml" \
  -I "$PLAT" \
  -R "$BUILD/res_compiled/res.zip" \
  --java "$BUILD/gen" \
  -o "$BUILD/unaligned.apk"

javac --release 8 -encoding UTF-8 -cp "$PLAT" -d "$BUILD/obj" \
  $(find "$DIR/src" "$BUILD/gen" -name "*.java")

java -cp "$BT/lib/d8.jar" com.android.tools.r8.D8 \
  --lib "$PLAT" --min-api 24 --output "$BUILD/dex" \
  $(find "$BUILD/obj" -name "*.class")

cp "$BUILD/unaligned.apk" "$BUILD/with_dex.apk"
"$PY" - "$BUILD/with_dex.apk" "$BUILD/dex/classes.dex" <<'PYEOF'
import sys, zipfile
apk, dex = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(apk, 'a', zipfile.ZIP_DEFLATED) as z:
    z.write(dex, 'classes.dex')
PYEOF

"$BT/zipalign.exe" -f 4 "$BUILD/with_dex.apk" "$BUILD/unsigned.apk"

KEYSTORE="$DIR/keystore/debug.keystore"
mkdir -p "$DIR/keystore"
if [ ! -f "$KEYSTORE" ]; then
  keytool -genkeypair -v -keystore "$KEYSTORE" -storepass android -alias debug \
    -keypass android -keyalg RSA -keysize 2048 -validity 10000 \
    -dname "CN=ZhaBao,O=ZhaShuOpenSource,C=CN" >/dev/null 2>&1
fi

java -jar "$BT/lib/apksigner.jar" sign --ks "$KEYSTORE" --ks-pass pass:android \
  --key-pass pass:android --out "$OUT_DIR/ZhaBaoScreenSaver.apk" "$BUILD/unsigned.apk"
rm -f "$OUT_DIR/ZhaBaoScreenSaver.apk.idsig"

ls -lh "$OUT_DIR/ZhaBaoScreenSaver.apk"
