# Android implementation (Kotlin)

The app is on `main` (`apps/android`). Keep the View screens: they are what ships. No Compose
migration and no new dependency.

## What to copy

| From | To |
| --- | --- |
| `dist/android/java/OlympusTokens.kt` | `app/src/main/java/org/rhea/workspace/` |
| `android-kit/OlympusMotion.kt` | same folder |
| `dist/android/res/values/olympus_tokens.xml` | `res/values/` |
| `dist/android/res/interpolator/*`, `dist/android/res/anim/*` | `res/interpolator/`, `res/anim/` |

Both Kotlin files compile with Kotlin 2.1.20 against the API 35 classes of
`robolectric/android-all`. A Gradle build, lint and device run are still to do.

## Skin resolution: change this first

`AlphaSkin.fromAccent` identifies a module by its accent colour. In the web palettes MEGA, Íris
and Meu Drive all use a white accent, so the lookup would pick the wrong module. Replace it with a
theme attribute:

```xml
<!-- res/values/attrs.xml -->
<resources><attr name="olympusSkin" format="integer" /></resources>

<!-- in each theme: 0 workspace, 1 Íris, 2 MEGA, 3 Telegram, 4 Drive -->
<item name="olympusSkin">1</item>
```

```kotlin
internal fun Context.alphaSkin(): AlphaSkin {
    val value = TypedValue()
    val found = theme.resolveAttribute(R.attr.olympusSkin, value, true)
    return AlphaSkin.entries.getOrElse(if (found) value.data else 0) { AlphaSkin.RHEA }
}
```

Update `AlphaSkinTest` to the new lookup and keep its contrast assertions, adding
`outline` on `card` at 3:1.

## Palette mapping

`AlphaSkin` keeps its fields and takes its values from `OlympusPalettes`.

| `AlphaSkin` field | `OlympusColors` |
| --- | --- |
| `background` | `bg` |
| `card` | `surface` |
| `rule` (control borders) | `outline` |
| `text` / `muted` | `textPrimary` / `textMuted` |
| `accent` / `onAccent` | `accent` / `onAccent` |
| `glow` / `deepGlow` | `surfaceContainerHigh` / `surface` |

Skins: `RHEA` = `floresta`, `IRIS` = `irisDark`, `MEGA` = `megaDark`, new `TELEGRAM` =
`telegramDark`, new `DRIVE` = `driveDark`. Delete `AlphaPalette` and use the screen's skin.
Update `windowBackground`, system bar and dialog colours in `styles.xml` to the same values.

## File by file

| File | Change | Closes |
| --- | --- | --- |
| `AlphaViews.kt` | `alphaTitle` uses EB Garamond 400 at `headline`; sizes and spacing from tokens; add `alphaField`, `alphaRow`, `alphaStatus`; `alphaButton` gets `olympusPressable` and a danger flag; `alphaReveal` delegates to `olympusEnter`. | X2, A3, A4, A8, A9 |
| `AlphaHomeActivity.kt` | One version label; tiles pass their skin explicitly, including Telegram and Drive; section spacing from tokens. | A6, X3 |
| `NativeDriveActivity.kt`, `NativeMegaActivity.kt`, `AlphaFilesActivity.kt` | File and folder lists use `alphaRow`; animate new results only; horizontal progress for loading. | A4, A5 |
| `NativeModuleActivity.kt` | Choose the theme per module before `super.onCreate`, as Íris already does; results as rows. | X3, A5 |
| `ShaftMigrationActivity.kt` | Status card and progress use the shared helpers. | A5 |
| `styles.xml` | Palettes, `olympusSkin`, dialog animation to the generated files; delete `olympus_dialog_*` duplicates by overwriting them. | X1, X4 |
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
