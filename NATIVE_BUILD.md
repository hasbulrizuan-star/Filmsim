# Building FilmSim Pocket as Native Android (.apk) & Windows (.exe)

This project includes starter native configurations so you can compile standalone `.apk` and `.exe` apps locally after exporting to GitHub. Running natively removes browser limitations:

- **Higher resolution cap**: Automatically unlocks up to **12K** on Windows `.exe` (capped by GPU `MAX_TEXTURE_SIZE`) and **8K** on Android `.apk` (vs 4K on mobile web).
- **Native OS file dialogs**: Opens all camera RAW extensions (`.dng`, `.arw`, `.cr2`, `.cr3`, `.nef`, `.raf`, `.rw2`, `.orf`, `.pef`) without browser picker filtering.
- **Native Save dialogs**: Writes JPEG/PNG exports directly to disk on Windows (single folder prompt for batch export, and individual images to `DCIM/FilmSim` on Android).
- **No tab killing**: Prevents Chromium background throttling on desktop and lets Android use `largeHeap="true"`.
- **100% offline compressed RAW decoding**: Automatically loads `./libraw-wasm/index.mjs` from `public/libraw-wasm/` if present before falling back to the CDN.

---

## 1. Automated GitHub Actions Build (Recommended)

Push to `main` (or run **Actions → Build Android APK & Windows EXE → Run workflow**). Both artifacts are compiled automatically in parallel:
- **`FilmSim-Pocket-Windows-EXE`**: `FilmSim-Pocket-Setup-1.0.0.exe` (installer) and `FilmSim-Pocket-Portable-1.0.0.exe` (portable)
- **`FilmSim-Pocket-Android-APK`**: `app-debug.apk`

---

## 2. Build Windows `.exe` Locally (Electron)

Bundle `libraw-wasm` for offline RAW decoding (optional):

```bash
npm install --no-save libraw-wasm
mkdir -p public/libraw-wasm
cp -r node_modules/libraw-wasm/dist/* public/libraw-wasm/
```

Then build the web assets, icon, and Windows `.exe`:

```bash
npm run build
node electron/generate-icon.mjs
npm install --save-dev electron@^33 electron-builder@^25
npx electron-builder --config electron-builder.json --win --x64
```

Output executables appear in `release/`:
- `FilmSim-Pocket-Setup-1.0.0.exe` (installer)
- `FilmSim-Pocket-Portable-1.0.0.exe` (portable)

To test before packaging:

```bash
npx electron electron/main.cjs
```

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
