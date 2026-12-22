#!/bin/bash
# Runs the UI tests on the connected device.
# Gradle succeeds even when it could not install the app, so this checks that tests ran.
set -uo pipefail
cd "$(dirname "$0")"
results=app/build/outputs/androidTest-results

for _ in 1 2; do
  # A new emulator may restart its services shortly after it says it is ready.
  timeout 120 bash -c 'until adb shell pm path android && sleep 10 && adb shell pm path android; do sleep 3; done' >/dev/null
  adb reverse tcp:4173 tcp:4173 # to the server that apps/test-server.sh started
  rm -rf "$results"
  # Everything is built by now, so a small heap is enough beside the emulator.
  ./gradlew --console=plain -Dorg.gradle.jvmargs=-Xmx1g connectedDebugAndroidTest
  status=$?
  if grep -rqs '<testcase' "$results"; then
    ((status == 0)) || adb logcat -d -b crash
    exit "$status"
  fi
  echo "No test ran."
done
adb logcat -d -b crash
exit 1
