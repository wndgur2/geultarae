#!/bin/bash
# Builds the engine for the platforms in "$@" (macos ios sim) into Generated/.
set -euo pipefail
cd "$(dirname "$0")/.."
out=$PWD/apple/Generated
export IPHONEOS_DEPLOYMENT_TARGET=18.0 MACOSX_DEPLOYMENT_TARGET=15.0
[[ $# -gt 0 ]] || set -- macos ios sim

cargo build --locked -p yeobaek-engine
cargo run --locked -q -p yeobaek-engine --features bindgen --bin uniffi-bindgen -- \
  generate target/debug/libyeobaek_engine.dylib --language swift --no-format --out-dir "$out/swift"
mkdir -p "$out/headers"
mv "$out/swift/YeobaekEngineFFI.h" "$out/headers/"
mv "$out/swift/YeobaekEngineFFI.modulemap" "$out/headers/module.modulemap"

libraries=()
for platform in "$@"; do
  case $platform in
    macos) targets=(aarch64-apple-darwin x86_64-apple-darwin) ;;
    ios) targets=(aarch64-apple-ios) ;;
    sim) targets=(aarch64-apple-ios-sim) ;;
    *) echo "Unknown platform: $platform" >&2; exit 1 ;;
  esac
  rustup target add "${targets[@]}"
  built=()
  for target in "${targets[@]}"; do
    cargo build --locked --release -p yeobaek-engine --target "$target"
    built+=("target/$target/release/libyeobaek_engine.a")
  done
  mkdir -p "$out/$platform"
  lipo -create "${built[@]}" -output "$out/$platform/libyeobaek_engine.a"
  libraries+=(-library "$out/$platform/libyeobaek_engine.a" -headers "$out/headers")
done
rm -rf "$out/YeobaekEngine.xcframework"
xcodebuild -create-xcframework "${libraries[@]}" -output "$out/YeobaekEngine.xcframework"
