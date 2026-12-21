# Building FilmSim Pocket as Native Android (.apk) & Windows (.exe)

This project includes starter native configurations so you can compile standalone `.apk` and `.exe` apps locally after exporting to GitHub. Running natively removes browser limitations:

- **Higher resolution cap**: Automatically unlocks up to **12K** on Windows `.exe` (capped by GPU `MAX_TEXTURE_SIZE`) and **6K** on Android `.apk` (vs 4K on mobile web).
- **Native OS file dialogs**: Opens all camera RAW extensions (`.dng`, `.arw`, `.cr2`, `.cr3`, `.nef`, `.raf`, `.rw2`, `.orf`, `.pef`) without Android Photo Picker filtering.
- **Native Save dialogs**: Writes JPEG/PNG/ZIP exports directly to disk on Windows.
- **No tab killing**: Prevents Chromium background throttling on desktop and lets Android use `largeHeap="true"`.
- **100% offline compressed RAW decoding**: Automatically loads `./libraw-wasm/index.mjs` from `public/libraw-wasm/` if present before falling back to the CDN.

---

## 1. Bundle `libraw-wasm` for 100% Offline RAW Decoding (Recommended)

Before building either the `.apk` or `.exe`:

```bash
npm install --save-dev libraw-wasm
mkdir -p public/libraw-wasm
cp -r node_modules/libraw-wasm/dist/* public/libraw-wasm/
```

Then build the web assets:

```bash
npm run build
```

---

## 2. Build Windows `.exe` (Electron)

On Windows (or CI with Wine):

```bash
npm install --save-dev electron electron-builder
npx electron-builder --config electron-builder.json --win
```

Output installers appear in `release/`:
- `FilmSim Pocket Setup *.exe` (installer)
- `FilmSim Pocket *.exe` (portable)

To test before packaging:

```bash
npx electron electron/main.cjs
```

*(Optional)* Add `"main": "electron/main.cjs"` to `package.json` if Electron asks for an entry point.

---

## 3. Build Android `.apk` (Capacitor + Android Studio)

Install Android Studio + JDK 17+, then run:

```bash
npm install @capacitor/core @capacitor/android
npm install --save-dev @capacitor/cli
npx cap add android
npx cap sync android
```

### Recommended Android Manifest tweaks (removes memory & RAW limits)

Open `android/app/src/main/AndroidManifest.xml` and add `android:largeHeap="true"` on the `<application>` tag so Android won't kill the app when processing multiple 24–50MP RAW photos:

```xml
<application
    android:largeHeap="true"
    ...>
```

Then open in Android Studio and build the APK:

```bash
npx cap open android
```

In Android Studio: **Build → Build Bundle(s) / APK(s) → Build APK(s)**.
