# RestaurantOS mobile setup

## Project
- Location: `mobile/`
- Stack: Expo SDK 58, React Native 0.88, React Navigation, TanStack Query, Zustand, secure storage, Socket.IO-ready service layer.
- Native Android project: `mobile/android/`

## Environment
- Emulator API URL: `http://10.0.2.2:4000`
- USB physical device: `adb reverse tcp:4000 tcp:4000`, then `EXPO_PUBLIC_API_URL=http://127.0.0.1:4000`
- LAN physical device: `EXPO_PUBLIC_API_URL=http://<laptop-ip>:4000`

## Google configuration (credential blocker)
1. Create Android OAuth credential with package `com.restaurantos.mobile` and the release/debug SHA-1 certificates.
2. Create one Web OAuth client ID for `google-signin` and set `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`.
3. Set backend `GOOGLE_CLIENT_IDS` to the exact allowed Web and/or Android audience IDs.
4. Provision the employee's backend account first; Google login links only by verified email or stable subject and never creates a role.
5. Restart Metro and rebuild `android/` after credential changes.

## Physical Android sign-in connectivity
- Start the backend on port `4000`.
- Run `adb reverse tcp:4000 tcp:4000` before development sign-in.
- The mobile development default is `http://127.0.0.1:4000`.
- The emulator override is `EXPO_PUBLIC_API_URL=http://10.0.2.2:4000`.
- Install the native development APK, not Expo Go: `adb install -r mobile/android/app/build/outputs/apk/debug/app-debug.apk`.
- The regular database was backed up before the six pending mobile migrations were applied on 29 November 2026.

## Commands
```sh
cd /home/mathan/Desktop/new_os_build_by_me/backend
npm run dev

cd ../mobile
npm install
npm run typecheck
npx expo start --clear
npm run android
npm run build:debug
```

The debug APK is `mobile/android/app/build/outputs/apk/debug/app-debug.apk`.

## Kali Linux ENOSPC recovery
The backend development script now starts without an inotify watcher:

```sh
npm --prefix /home/mathan/Desktop/new_os_build_by_me/backend run dev
```

To retain hot reload, raise the system inotify limit permanently:

```sh
sudo tee /etc/sysctl.d/99-inotify.conf <<'EOF'
fs.inotify.max_user_watches=524288
fs.inotify.max_user_instances=512
EOF
sudo sysctl --system
npm --prefix /home/mathan/Desktop/new_os_build_by_me/backend run dev:watch
```

Close stale `tsx watch` processes if needed:

```sh
pkill -f 'tsx watch src/server.ts' || true
```

## Revised frontline entry
Waiter, Cashier and Kitchen Staff open directly into the shared operational dashboard. No role-specific bottom navigation is needed; manager and admin management areas keep their authorized navigation. The authoritative interaction and status rules are in `RESTAURANTOS_NATIVE_MOBILE_WORKFLOW_SPEC.md`.
