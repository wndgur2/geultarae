#!/bin/bash
# Used by Gradle: build-engine.sh <jniLibs folder> <Kotlin folder> <ABI>...
set -euo pipefail
libraries=$1 bindings=$2
shift 2
cd "$(dirname "$0")/.."
tools=$(echo "$NDK"/toolchains/llvm/prebuilt/*/bin)

cargo build --locked -p yeobaek-engine
host=target/debug/libyeobaek_engine.so
[[ $(uname) == Linux ]] || host=target/debug/libyeobaek_engine.dylib
rm -rf "${bindings:?}"/* "${libraries:?}"/*
cargo run --locked -q -p yeobaek-engine --features bindgen --bin uniffi-bindgen -- \
  generate "$host" --language kotlin --no-format --out-dir "$bindings"

for abi in "$@"; do
  case $abi in
    arm64-v8a) target=aarch64-linux-android ;;
    x86_64) target=x86_64-linux-android ;;
    *) echo "Unknown ABI: $abi" >&2; exit 1 ;;
  esac
  rustup target add "$target"
  name=${target//-/_}
  upper=$(tr a-z A-Z <<<"$name")
  env "CC_$name=$tools/${target}28-clang" "AR_$name=$tools/llvm-ar" \
    "CARGO_TARGET_${upper}_LINKER=$tools/${target}28-clang" \
    cargo build --locked --release -p yeobaek-engine --target "$target"
  mkdir -p "$libraries/$abi"
  cp "target/$target/release/libyeobaek_engine.so" "$libraries/$abi/"
done
