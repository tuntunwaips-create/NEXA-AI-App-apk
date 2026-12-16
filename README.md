# NEXA AI — Android APK Build Project (Capacitor)

This project packages **NEXA AI** (`www/`) into an installable Android `.apk` and is pre-configured with your Render backend (`https://nexa-ai-app.onrender.com/api/chat`).

## Option 1: Build APK Locally (Android Studio / PC)
```bash
npm install
npx cap add android
npx cap sync android
npx cap open android
```
In Android Studio:
1. Wait for Gradle sync to finish.
2. Click **Build → Build Bundle(s) / APK(s) → Build APK(s)** (or run `./gradlew assembleDebug` inside `android/`).
3. Find the APK at: `android/app/build/outputs/apk/debug/app-debug.apk`.

## Option 2: Build APK Automatically on GitHub (No Android Studio Needed)
1. Upload all files in this folder (including `.github/workflows/build-apk.yml`) to a GitHub repository.
2. Open the **Actions** tab in your GitHub repository and run **Build NEXA AI Android APK**.
3. Download **`NEXA-AI-debug-apk`** from the workflow run's **Artifacts** section.
