# Android implementation (Kotlin)

The app is on `main` (`apps/android`). Keep the View screens: they are what ships. No Compose
migration and no new dependency.

## Decision: web colours, Android conventions

The owner chose the web palettes for Android while keeping the app's own standard.

| From the web | Stays as Android does it today |
| --- | --- |
| Colour values of the workspace and module pages | `AlphaSkin` with the same nine fields, so screens keep their calls |
| EB Garamond headings | Shapes 6 / 12 / 16 and 48 dp controls |
| Status colours | Full-screen and tile gradient for module skins (`moduleSurface`) |
| | Ripple, system dialogs and system bars tinted per module through themes |
| | Android dialog fill equal to the card colour |
| | Platform back, activity transitions and animator settings |

## What to copy

| From | To | Note |
| --- | --- | --- |
| `dist/android/java/AlphaSkin.kt` | `app/src/main/java/org/rhea/workspace/` | replaces the current file |
| `dist/android/java/OlympusTokens.kt` | same folder | new |
| `android-kit/OlympusMotion.kt` | same folder | new |
| `android-kit/AlphaSkinTest.kt` | `app/src/test/java/org/rhea/workspace/` | replaces the current test |
| `dist/android/res/values/styles.xml` | `res/values/` | replaces the current file |
| `dist/android/res/values/attrs.xml`, `olympus_tokens.xml` | `res/values/` | new |
| `dist/android/res/interpolator/*` | `res/interpolator/` | new |
| `dist/android/res/anim/*` | `res/anim/` | replaces the dialog pair |

Then edit two existing files. Without these the build fails on the removed `fromAccent`.

In `AlphaViews.kt`, replace `alphaSkin()`:

```kotlin
internal fun Context.alphaSkin(): AlphaSkin {
    val value = TypedValue()
    val found = theme.resolveAttribute(R.attr.olympusSkin, value, true)
    return AlphaSkin.fromIndex(if (found) value.data else 0)
}
```

The theme attribute is needed because MEGA, Íris and Meu Drive share a white accent in the web
palettes, so the accent can no longer identify a module.

In `AndroidManifest.xml`, give `NativeDriveActivity` the theme `@style/RheaAlphaDrive`. In
`NativeModuleActivity`, call `setTheme(R.style.RheaAlphaTelegram)` for Telegram next to the
existing Íris case.

### How this was checked

On a throwaway copy, the View sources with the new files and the `alphaSkin()` change compiled
with Kotlin 2.1.20 against `robolectric/android-all` (API 35), and the three `AlphaSkinTest` tests
passed. Resource references resolve by name. The copy stubbed `R`, `BuildConfig` and
`FileProvider`, left out the unreached Compose files, and added two `!!` where `android-all` types
differ from the SDK. Gradle, `aapt2`, lint and a device run are still to do.

## Skins

| Skin | Palette | Theme | Screens |
| --- | --- | --- | --- |
| `RHEA` | `floresta` | `RheaAlpha` | Home, local files, organizer, assistants, catalog |
| `IRIS` | `irisDark` | `RheaAlphaIris` | Íris and its organizer entry |
| `MEGA` | `megaDark` | `RheaAlphaMega` | MEGA |
| `TELEGRAM` | `telegramDark` | `RheaAlphaTelegram` | Telegram |
| `DRIVE` | `driveDark` | `RheaAlphaDrive` | Google Drive and cloud library |

`rule` now uses the web `outline`, so borders are stronger than today and pass 3:1. The gradient
runs from `surfaceContainerHigh` through `surfaceContainer` to `surface`, all opaque.

## File by file

| File | Change | Closes |
| --- | --- | --- |
| `AlphaViews.kt` | `alphaTitle` uses EB Garamond 400 at `headline`; sizes and spacing from tokens; add `alphaField`, `alphaRow`, `alphaStatus`; `alphaButton` gets `olympusPressable` and a danger flag; `alphaReveal` delegates to `olympusEnter`. | X2, A3, A4, A8, A9 |
| `AlphaHomeActivity.kt` | One version label; tiles pass their skin explicitly, including Telegram and Drive; section spacing from tokens. | A6, X3 |
| `NativeDriveActivity.kt`, `NativeMegaActivity.kt`, `AlphaFilesActivity.kt` | File and folder lists use `alphaRow`; animate new results only; horizontal progress for loading. | A4, A5 |
| `NativeModuleActivity.kt` | Choose the theme per module before `super.onCreate`, as Íris already does; results as rows. | X3, A5 |
| `ShaftMigrationActivity.kt` | Status card and progress use the shared helpers. | A5 |
| `AlphaViews.kt` (`AlphaPalette`) | Delete the object; Home, Files and Drive read `alphaSkin()` instead. Until then they keep the old greens. | X1 |
| `res/drawable/ic_alpha_*.xml` | Stroke `#FFFFFF`; tint at use. | A10 |
| `res/font/` | Add EB Garamond Regular (TTF, OFL, licence already in `assets/licenses`); remove `source_serif_display.ttf` and its licence once unused. | X2 |

## Unreached code

`MainActivity`, `RheaFrame`, `RheaTheme`, `DesignTokens`, `LibraryChooserActivity`, `RheaBrand`
and `rhea_mark.xml` have no entry point. `RheaPresentationTest` covers helpers in `RheaTheme`, and
`MainActivity` may still be wanted as a prototype. Removal is an owner decision (D2); do not
restyle them meanwhile.

## Marfim on Android

The palettes are generated, but a light theme also needs a light parent theme, light system bar
icons and a place to choose the tone. It is a later step (D3).

## Verify

```sh
./gradlew :app:testDebugUnitTest :app:lintDebug :app:assembleDebug
```

Then on a device or emulator, at 360 dp and at least 600 dp wide: every screen, font scale 1.3 and
2.0, animations off, TalkBack over rows and dialogs, and a progress run in the organizer.
