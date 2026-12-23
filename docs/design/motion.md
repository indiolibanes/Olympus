# Motion

## Tokens

| Duration | ms | Use |
| --- | --- | --- |
| `press` | 100 | pressed scale |
| `exit` | 120 | anything leaving |
| `fast` | 160 | colour, border, hover, small toggles |
| `standard` | 220 | screen and block entrance, dialog in, expand, progress step |
| `large` | 350 | sheet, hero entrance |

| Easing | Curve | Use |
| --- | --- | --- |
| `enter` | 0, 0, 0.4, 1 | arriving |
| `exit` | 0.4, 0, 1, 1 | leaving |
| `move` | 0.45, 0, 0.4, 1 | position and size changes |
| `spring` | 0.3, 1.3, 0.5, 1 | success confirmation only |

Loops (ms per cycle): shimmer 1400, pulse 2000, breathe 2300, ambient 24000.

## Patterns

| Pattern | Behaviour | Android |
| --- | --- | --- |
| Screen entrance | from 0.84 opacity and 6 dp below, `standard`, `enter` | `olympusEnter()` replaces `alphaReveal()` |
| New results | the same, 24 ms steps, at most 8 steps | `olympusEnterChildren()` |
| Appending a page | only the new rows enter | call `olympusEnter()` on appended rows |
| Removal | fade, `exit`; layout closes after | `olympusExit()` |
| Press | scale 0.98, `press` | `olympusPressable()` and ripple |
| Dialog | in: fade and 0.97 scale, `standard`; out: `exit` | generated `olympus_dialog_*` |
| Progress | value tweens `standard`; indeterminate is linear | `olympusProgress()` |
| Success | one `spring` pop, `large`; the text is already there | `OvershootInterpolator` is not needed; use the curve |
| Activity change | platform default, so predictive back keeps working | no override |

Web equivalents live in `dist/web/olympus-tokens.css` as `--motion-*`.

## Rules

- Content is readable and clickable from the first frame. No entrance starts at zero opacity.
- Animate opacity and transforms. Do not animate layout size in lists.
- A refresh that returns the same rows does not replay the entrance.
- At most one loop on screen besides real progress. Ambient glows belong to landing headers.
- Rhea's lamps keep their own behaviour, owned by `lamps.mjs`. Where Android shows lamps, one
  cycle is `breathe` and it stops when the window is hidden.

## Reduced motion

- **Web:** `prefers-reduced-motion: reduce` removes movement and loops. The global rule in
  `styles.css` stays. Script-driven animation (canvas, Three.js) checks the media query itself.
- **Android:** check `ValueAnimator.areAnimatorsEnabled()` and set the final state at once.
  Window animations already follow the system scale.
- Contrast preferences and forced colours also remove glows, sweeps and glass.

## Mapping current web literals

| Current | Becomes |
| --- | --- |
| `.16s`, `.18s`, `.2s ease` | `fast`, `enter` |
| `.22s` to `.32s` | `standard`, `enter` |
| `.35s` to `.45s` | `large`, `enter` |
| `cubic-bezier(.2,.8,.2,1)`, `(.2,.8,.3,1)` | `enter` |
| `cubic-bezier(.3,1.3,.5,1)` | `spring` for success; `enter` elsewhere |
| 1.3 to 1.8 s sweeps | `shimmer` |
| delays of 22, 24 or 28 ms per item | `--motion-stagger` |
