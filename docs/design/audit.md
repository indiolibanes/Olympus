# Visual audit

Base: `main` at `67e820e` (PR #297). Method: source reading, plus 32 captures of the built web
interface at 390 and 1200 px in Floresta and Marfim, with no backend. The Android app was read
from source only; it was not built or run.

Severity: **A** breaks consistency at a glance, **B** noticeable, **C** maintenance debt.

## Across platforms

| ID | Sev | Finding | Evidence |
| --- | --- | --- | --- |
| X1 | A | Android Olympus screens use mint on near-black green (`#9EECAE` on `#091C17`); the web uses gold on Floresta (`#e9c75b` on `#0e2a21`). | `AlphaSkin.kt`, `AlphaViews.kt`, `styles.xml`; `tones.css` |
| X2 | A | Android headings use Source Serif 4; web headings use EB Garamond. Android ships only the EB Garamond italic. | `AlphaViews.kt` `alphaTitle`, `res/font/`; `tones.css:122` |
| X3 | A | Android has palettes for RHEA, Íris and MEGA only. Telegram and Drive screens are green there and blue on the web. | `AlphaHomeActivity.kt:123-125` |
| X4 | B | Android Íris and MEGA palettes follow the web navigation hues, not the web module pages. | `AlphaSkin.kt`; `views.css` |

## Android

| ID | Sev | Finding | Evidence |
| --- | --- | --- | --- |
| A1 | B | Two UI stacks. The launcher uses Views; a Compose stack with palettes `noite`, `ametista`, `esmeralda`, `papel` remains, and no caller opens it. | `MainActivity.kt`, `RheaFrame.kt`, `RheaTheme.kt`, `DesignTokens.kt` |
| A2 | C | No caller opens `LibraryChooserActivity` or constructs `RheaBrand`; `rhea_mark.xml` has no reference. | search of `app/src/main` |
| A3 | A | Fields, dialogs, check boxes and progress bars keep platform defaults: no shared field shape or font. | five `EditText(this)` sites |
| A4 | B | Lists are stacks of secondary buttons; a file, a folder and a command look alike. | `NativeDriveActivity.kt`, `NativeMegaActivity.kt`, `AlphaFilesActivity.kt` |
| A5 | B | Loading is shown three ways: indeterminate spinner, horizontal bar, or text only. | `AlphaFilesActivity`, `ShaftMigrationActivity`, the three native module screens |
| A6 | B | The home header prints the version twice (`Alpha · x` and `α x`). | `AlphaHomeActivity.kt:72-76` |
| A7 | B | Control borders are below 3:1 against their card: RHEA 2.24, MEGA 2.37, Íris 2.85. | `AlphaSkin.kt` values |
| A8 | C | Spacing uses about twenty literal values, including 7, 9, 19 and 22 dp. | `alphaAdd` and `setPadding` calls |
| A9 | C | Motion is one reveal (185 ms) and one dialog pair (180/120 ms) with their own curves. Exits, list updates and press have no shared rule. | `AlphaViews.kt`, `res/anim/` |
| A10 | C | Module icons hard-code `#A4E7C9`; screens then tint them. | `res/drawable/ic_alpha_*.xml` |

## Web

| ID | Sev | Finding | Evidence |
| --- | --- | --- | --- |
| W1 | A | The floating "Operações" button is green on the red MEGA page and the other module pages; its colours are literals. | `operations/OperationsCenter.astro` style block |
| W2 | B | The button is inline on Home, Meu Drive and Íris and floating elsewhere. | `<OperationsCenter inline />` usage |
| W3 | B | The published collection on Nuvem is in English inside a pt-BR interface. It is marked `lang="en"`, so it may be intentional. | `cloud/PublishedCollection.astro:1` |
| W4 | B | The catalog page has no workspace navigation and shows a bare status line. | `pages/olympus/image-catalog/` |
| W5 | B | The tone picker exists only on Home; `/olympus/rhea` does not load `settings.js` and stays dark in Marfim. | `[...preview].astro`, `pages/olympus/rhea/index.astro` |
| W6 | B | Module heroes differ: card on Nuvem, open on MEGA, Telegram and Íris; the eyebrow is missing on Íris. | captures |
| W7 | B | 52 `transition`/`animation` declarations use literal timing against 28 that use the motion tokens. | CSS and Astro under `src/` |
| W8 | C | 52 distinct `border-radius` values and 14 distinct width breakpoints. | same |
| W9 | C | Two definitions of `--font-heading`; the Source Serif one is always overridden. | `styles.css:6`, `tones.css:122` |
| W10 | C | `tokens.css` still defines `noite`, `ametista` and `esmeralda`, which `settings.js` can no longer select. | `tokens.css`, `public/rhea-ui/settings.js` |
| W11 | C | Nuvem repeats the Telegram blue family with slightly different values. | `cloud/cloud.css`, `views.css` |
| W12 | C | Focus rings are 2 px or 3 px, with three colour sources. | `styles.css`, `views.css`, `cloud.css`, `gdrive/styles.css` |
| W13 | C | The identity guide still describes a serious mode; `settings.js` always sets `autoral`. | `docs/brand/IDENTITY.md` |

## What is already sound

Keep these: semantic colour tokens and the contrast test for module palettes, the three action
tiers in `ui.css`, reduced motion and forced colours handling on the web, the Android shape set,
animator checks before Android motion, live-region status text and 48 dp controls.
