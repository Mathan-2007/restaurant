# Mobile release preparation

## Verified
- Application identity: `RestaurantOS`
- Android package: `com.restaurantos.mobile`
- Version name: `1.0.0`
- Version code: `1`
- Debug APK: `mobile/android/app/build/outputs/apk/debug/app-debug.apk`

## Release blockers
- Google Android/Web OAuth credentials and SHA-1/SHA-256 fingerprints.
- Release keystore and store passwords.
- Production API HTTPS origin and exact CORS allowlist.
- Push notification credentials.
- Physical printer/print bridge verification.
- Staging rollout and native screenshots from a real emulator/device.

## Commands
```sh
cd mobile
npx expo prebuild --platform android --clean
npm run build:debug
npm run build:release
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

Signing keys must be excluded from source control and generated or supplied outside this repository.

## 29 November 2026 implementation build
- Debug APK rebuilt successfully after the single-dashboard and backend task-timing changes at `mobile/android/app/build/outputs/apk/debug/app-debug.apk`.
- Installed on the attached Android device. The device did not show the app surface during this run, so screenshot QA remains pending.
