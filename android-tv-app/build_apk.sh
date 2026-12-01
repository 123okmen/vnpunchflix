#!/usr/bin/env bash
set -euo pipefail

SDK_ROOT="/opt/android-sdk"
BT="$SDK_ROOT/build-tools/34.0.0"
PLATFORM_JAR="$SDK_ROOT/platforms/android-34/android.jar"
WORK="/tmp/vnpf_tv_build"
KEYSTORE_DIR="/opt/ai-factory/secrets"
KEYSTORE="$KEYSTORE_DIR/vnpunchflix-tv-release.jks"
KEY_ALIAS="vnpunchflix_tv"
KEY_PASS="VnpfTv2026ReleaseKey!"

rm -rf "$WORK/build"
mkdir -p "$WORK/build/gen" "$WORK/build/obj" "$WORK/build/res_compiled" "$WORK/build/dex" "$WORK/build/out"
cd "$WORK"

# 1. Generate TV Banner (320x180) & Launcher Icon (192x192)
python3 generate_tv_assets.py

# 2. Compile & Link Android Resources with aapt2
"$BT/aapt2" compile --dir res -o build/res_compiled/resources.zip
"$BT/aapt2" link \
  -o build/out/unsigned.apk \
  -I "$PLATFORM_JAR" \
  --manifest AndroidManifest.xml \
  --java build/gen \
  --min-sdk-version 21 \
  --target-sdk-version 34 \
  --version-code 1 \
  --version-name "1.0.0" \
  build/res_compiled/resources.zip

# 3. Compile Java sources (Java 8 bytecode -> Android 5.0 through Android 15!)
javac --release 8 \
  -classpath "$PLATFORM_JAR" \
  -d build/obj \
  build/gen/dev/vnpunchflix/tv/R.java \
  src/dev/vnpunchflix/tv/MainActivity.java

# 4. Dex with Google official d8
"$BT/d8" --min-api 21 --lib "$PLATFORM_JAR" --output build/dex $(find build/obj -name '*.class')

# 5. Add classes.dex into APK & zipalign
cd build/dex
zip -q -u ../out/unsigned.apk classes.dex
cd "$WORK"
"$BT/zipalign" -p -f 4 build/out/unsigned.apk build/out/aligned.apk

# 6. Create persistent release signing key (once) & sign with v1+v2+v3
sudo mkdir -p "$KEYSTORE_DIR"
if [ ! -f "$KEYSTORE" ]; then
  sudo keytool -genkeypair -v \
    -keystore "$KEYSTORE" \
    -storepass "$KEY_PASS" \
    -keypass "$KEY_PASS" \
    -alias "$KEY_ALIAS" \
    -keyalg RSA -keysize 2048 -validity 10000 \
    -dname "CN=VNPunchFlix TV, OU=Streaming, O=VNPunchFlix, L=HoChiMinh, C=VN" >/dev/null 2>&1
  sudo chmod 600 "$KEYSTORE"
fi

sudo "$BT/apksigner" sign \
  --ks "$KEYSTORE" \
  --ks-key-alias "$KEY_ALIAS" \
  --ks-pass "pass:$KEY_PASS" \
  --key-pass "pass:$KEY_PASS" \
  --v1-signing-enabled true \
  --v2-signing-enabled true \
  --v3-signing-enabled true \
  --out build/out/VNPunchFlix-TV-v1.0.apk \
  build/out/aligned.apk

sudo chmod 644 build/out/VNPunchFlix-TV-v1.0.apk

echo "=== VERIFYING APK SIGNATURE (v1+v2+v3) ==="
"$BT/apksigner" verify --verbose build/out/VNPunchFlix-TV-v1.0.apk
echo "=== VERIFYING APK MANIFEST & LEANBACK BADGING ==="
"$BT/aapt2" dump badging build/out/VNPunchFlix-TV-v1.0.apk
ls -lh build/out/VNPunchFlix-TV-v1.0.apk
sha256sum build/out/VNPunchFlix-TV-v1.0.apk
