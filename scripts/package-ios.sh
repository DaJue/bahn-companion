#!/usr/bin/env bash
set -euo pipefail

mode="${1:-unsigned}"
if [[ "$(uname -s)" != "Darwin" ]] || ! command -v xcodebuild >/dev/null 2>&1; then
  echo "iPhone packaging requires macOS with Xcode 26 or newer." >&2
  exit 1
fi
if [[ "$mode" != unsigned && "$mode" != signed ]]; then
  echo "Usage: bash scripts/package-ios.sh [unsigned|signed]" >&2
  exit 2
fi
if [[ "$mode" == signed ]]; then
  : "${APPLE_TEAM_ID:?Set APPLE_TEAM_ID to the team configured in Xcode}"
  : "${EXPORT_OPTIONS_PLIST:?Set EXPORT_OPTIONS_PLIST to the path of a development or Ad Hoc export plist}"
  [[ -f "$EXPORT_OPTIONS_PLIST" ]] || { echo "Export plist does not exist." >&2; exit 2; }
  EXPORT_OPTIONS_PLIST="$(cd "$(dirname "$EXPORT_OPTIONS_PLIST")" && pwd)/$(basename "$EXPORT_OPTIONS_PLIST")"
fi

cd "$(dirname "$0")/.."
pnpm install --frozen-lockfile
pnpm sync:ios
mkdir -p release
work_dir="$(mktemp -d "${TMPDIR:-/tmp}/bahn-ios.XXXXXXXX")"
trap 'rm -rf -- "$work_dir"' EXIT
version="$(node -p "require('./package.json').version")"
project=ios/App/App.xcodeproj
common=(-project "$project" -scheme App -configuration Release -destination 'generic/platform=iOS')
if [[ -n "${IOS_BUNDLE_ID:-}" ]]; then
  common+=(PRODUCT_BUNDLE_IDENTIFIER="$IOS_BUNDLE_ID")
fi

if [[ "$mode" == unsigned ]]; then
  xcodebuild "${common[@]}" -derivedDataPath "$work_dir/build" CODE_SIGNING_ALLOWED=NO build
  mkdir "$work_dir/Payload"
  ditto "$work_dir/build/Build/Products/Release-iphoneos/App.app" "$work_dir/Payload/App.app"
  output="release/BahnCompanion-$version-ios-unsigned.ipa"
  ditto -c -k --keepParent "$work_dir/Payload" "$output"
  echo "Unsigned IPA for re-signing: $output"
else
  xcodebuild "${common[@]}" -archivePath "$work_dir/BahnCompanion.xcarchive" \
    DEVELOPMENT_TEAM="$APPLE_TEAM_ID" -allowProvisioningUpdates archive
  xcodebuild -exportArchive -archivePath "$work_dir/BahnCompanion.xcarchive" \
    -exportPath "$work_dir/export" -exportOptionsPlist "$EXPORT_OPTIONS_PLIST" -allowProvisioningUpdates
  ipa_file="$(find "$work_dir/export" -maxdepth 1 -type f -name '*.ipa' -print -quit)"
  [[ -n "$ipa_file" ]] || { echo "Xcode did not export an IPA." >&2; exit 1; }
  output="release/BahnCompanion-$version-ios.ipa"
  cp "$ipa_file" "$output"
  echo "Signed IPA: $output"
fi
