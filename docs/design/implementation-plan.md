# Implementation plan

One branch per phase, in order; merge only with the owner's authorization. Web and Android phases
are independent of each other after phase 0.

| Phase | Branch | Content | Accept when |
| --- | --- | --- | --- |
| 0 | this folder | Review tokens and the visual board; answer D1 to D5. | Owner approves. |
| 1 | `feat/android-design-tokens` | Skin attribute, palettes, fonts, shapes, spacing. | Unit tests, lint, APK; every screen captured on a device. |
| 2 | `feat/android-design-components` | Field, row, status, progress, header. | Same, plus TalkBack and font scale 2.0. |
| 3 | `feat/android-motion` | `OlympusMotion`, dialog animations. | Same, plus a run with animations off. |
| 4 | `chore/web-design-tokens` | Web steps 1, 2 and 5. | `npm test`, build, type checks; screenshots differ only on Operations and focus. |
| 5 | `chore/web-motion` | Web step 3. | Reduced motion checked; no layout difference. |
| 6 | `feat/web-shape-layout` | Web steps 4, 6 and 7. | New goldens reviewed image by image. |
| 7 | `feat/web-navigation-consistency` | Web steps 8 and 9. | Smokes updated without weaker assertions; mirror check. |

## Owner decisions

| ID | Question | Recommendation |
| --- | --- | --- |
| D1 | Android module colours: web page palettes, or keep the darker navigation-pill variants from PR #297? | Web page palettes: one source. |
| D2 | Remove the unreached Compose screens and other dead Android code? | Remove, in its own `chore/` branch. |
| D3 | Offer Terra and Marfim on Android? | Later; ship Floresta first. |
| D4 | Keep the English published collection on Nuvem? | Translate unless it is meant for an English-speaking audience. |
| D5 | Fold the Nuvem blues into the Telegram palette? | Yes. |

## Not verified

Android build, lint and device behaviour; real Cloudflare Access, Google OAuth and Telegram
states; authenticated web screens with real data; Terra captures; the Private mirror.
