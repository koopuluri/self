#!/bin/bash
# Build a Safari web extension with macOS Command Line Tools.
set -euo pipefail
cd "$(dirname "$0")"; here=$(pwd -P); root=$(cd ../../.. && pwd -P)
dir=${CAPTURE_DIRECTORY:-"$root/<3/data/browsing"}; [[ "$dir" == "$HOME/"* && -d "$dir" ]] || { echo 'Select an existing browsing directory inside your home.' >&2; exit 1; }
build="$here/build"
identity=${DEVELOPER_ID_APPLICATION-}
signing=(--sign -)
if [[ -n "$identity" ]]; then
    if [[ "$identity" != "Developer ID Application: "* ]]; then
        echo 'Set DEVELOPER_ID_APPLICATION to the full Developer ID Application certificate name.' >&2
        exit 1
    fi
    build="$build/developer-id"
    signing=(--sign "$identity" --options runtime --timestamp)
fi
app="$build/Stream Browsing.app"; ext="$app/Contents/PlugIns/Stream Browsing.appex/Contents"; bin=StreamBrowsing
mkdir -p "$app/Contents/MacOS" "$ext/Resources" "$ext/MacOS"; cp web/* "$ext/Resources/"
python3 - "$app/Contents" "$ext" "$dir" "$build" "$HOME" <<'PY'
import os,plistlib,sys
app,ext,folder,build,home=sys.argv[1:]; base='com.koopuluri.StreamBrowsing'
def put(f,d):
 with open(f,'wb') as out: plistlib.dump(d,out)
common=dict(CFBundleInfoDictionaryVersion='6.0',CFBundleName='Stream Browsing',CFBundleDisplayName='Stream Browsing',CFBundleVersion='1',CFBundleShortVersionString='1.0',LSMinimumSystemVersion='13.0')
put(app+'/Info.plist',dict(common,CFBundleIdentifier=base,CFBundleExecutable='StreamBrowsing',CFBundlePackageType='APPL',NSHighResolutionCapable=True))
put(ext+'/Info.plist',dict(common,CFBundleIdentifier=base+'.Extension',CFBundleExecutable='Extension',CFBundlePackageType='XPC!',CaptureDirectory=folder,NSExtension=dict(NSExtensionPointIdentifier='com.apple.Safari.web-extension',NSExtensionPrincipalClass='CaptureHandler')))
put(build+'/host.plist',{'com.apple.security.app-sandbox':True})
put(build+'/extension.plist',{'com.apple.security.app-sandbox':True,'com.apple.security.temporary-exception.files.home-relative-path.read-write':['/'+os.path.relpath(folder,home)+'/']})
PY
sdk=$(xcrun --sdk macosx --show-sdk-path); target="$(uname -m)-apple-macos13.0"
xcrun swiftc -sdk "$sdk" -target "$target" native/main.swift -o "$app/Contents/MacOS/$bin"
xcrun swiftc -sdk "$sdk" -target "$target" -parse-as-library -application-extension native/{Record,Handler}.swift -Xlinker -e -Xlinker _NSExtensionMain -o "$ext/MacOS/Extension"
codesign --force "${signing[@]}" --entitlements "$build/extension.plist" "${ext%/Contents}"
codesign --force "${signing[@]}" --entitlements "$build/host.plist" "$app"
if [[ -n "$identity" ]]; then
    requirement='anchor apple generic and certificate leaf[field.1.2.840.113635.100.6.1.13] exists'
    codesign --verify --strict -R="$requirement" "${ext%/Contents}"
    codesign --verify --strict -R="$requirement" "$app"
fi
codesign --verify --deep --strict "$app"; echo "$app"
