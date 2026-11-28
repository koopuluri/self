#!/bin/bash
set -eu
cd "$(dirname "$0")"
base="$HOME/Applications"; mkdir -p "$base"
app="$base/π.app"; stage=$(mktemp -d "$base/.pi-build.XXXXXXXX"); trap 'rm -rf "$stage"' EXIT
fingerprint=$(shasum -a 256 main.swift install.sh | shasum -a 256 | cut -d' ' -f1)
if [[ -e "$app" ]]; then
 [[ "$(cat "$app/Contents/Resources/build-id" 2>/dev/null)" = "$fingerprint" ]] && codesign --verify --strict "$app" && exit 0
 echo 'Existing π.app differs. Move it aside before installing; a rebuilt local signature may need new permission grants.' >&2; exit 1
fi
bundle="$stage/π.app"; mkdir -p "$bundle/Contents/MacOS" "$bundle/Contents/Resources"; printf '%s' "$fingerprint" > "$bundle/Contents/Resources/build-id"
cat > "$bundle/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>pi-computer</string><key>CFBundleIdentifier</key><string>local.self.pi.computer</string><key>CFBundleName</key><string>π</string><key>CFBundleDisplayName</key><string>π</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleVersion</key><string>1</string><key>LSUIElement</key><true/></dict></plist>
PLIST
xcrun swiftc -parse-as-library -O main.swift -o "$bundle/Contents/MacOS/pi-computer"
codesign --force --sign - "$bundle"; codesign --verify --strict "$bundle"; mv "$bundle" "$app"
