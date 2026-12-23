# Components

Values come from [tokens.json](tokens.json). Names on the right are the existing code to refine,
not new libraries.

## Action

| Tier | Appearance | Web | Android |
| --- | --- | --- | --- |
| Primary | accent fill, `onAccent` text | `.editorial-action.rhea-primary` | `alphaButton(primary = true)` |
| Secondary | transparent, 1 px `outline` | `.editorial-action` in a tool group | `alphaButton()` |
| Quiet | text in `accent`, no border | links, breadcrumbs | back button, "Ver prévia" |
| Danger | `danger` text and border | `#explorer-trash` pattern | new `danger` flag on `alphaButton` |

Shape `radius.control`, label style `type.label`, height `size.controlMin`, side padding
`space.4`. One primary per area.

States, the same on both platforms:

| State | Treatment |
| --- | --- |
| Hover (web) | `surfaceContainer`; primary uses `accentHover` |
| Pressed | scale 0.98, `duration.press`; Android adds the ripple |
| Focus | 3 px `accent` ring, 2 px offset |
| Disabled | 50% opacity, not focusable as an action |
| Busy | disabled, label names the work ("Enviando…"), progress beside it |

## Field

Visible label above, never placeholder only. `bg` fill, 1 px `outline`, `radius.control`,
`type.body`, minimum height `size.controlMin`. Error: `danger` border plus a sentence below that
says what to do. Android: style `EditText` once in a helper; do not rely on the platform default.

## Surfaces

| Surface | Shape | Padding |
| --- | --- | --- |
| Card / panel | `radius.surface`, `surface`, 1 px `outlineVariant` | `space.4` phone, `space.5` wide |
| Module tile | card with icon 24, title `type.subtitle`, description `type.bodySmall` | `space.3` |
| Dialog | `radius.dialog`, `surface`; Android keeps the system dialog shape | `space.5` |
| Tag / badge | `radius.tag` or pill, `accentContainer` | `space.1` by `space.3` |

`outlineVariant` is decorative. A border that identifies a control uses `outline`.

## Page header

Order: back (if any), eyebrow (`type.meta`, uppercase, muted), brand icon with title
(`type.headline`), one-sentence lede (muted), primary action. Module pages align left. Only the
Olympus and RHEA landing pages are centred. No card around the header.

## List row

File, folder, topic and connection rows are rows, not buttons: leading icon (folder or type),
name in `type.body`, one `type.meta` line, optional trailing action. Divider `outlineVariant`,
minimum height 56. The whole row is one target; a selected row has a 2 px inline-start `accent`
bar plus its checked state.

## Status, progress and empty states

- **Status line:** one sentence in a live region. Prefix icon or dot in `success`, `warning` or
  `danger` when it is an outcome.
- **Progress:** determinate bar when a total is known, with "n de N" in text. Otherwise an
  indeterminate bar. No centred spinners.
- **Empty:** what is missing and one action. "Esta pasta está vazia." plus "Enviar arquivo".
- **Error:** what failed, what is safe ("Nenhum arquivo foi movido."), what to do, and a retry.
  A raw server message may follow as detail; it is not the headline.
- **Toast:** only for results of an action when the status line is off screen. Never both with the
  same text.

## Operations entry

One component, two placements: inline in the page header where a header has actions, floating at
the lower end otherwise. Both use the page tokens.

## Copy

Interface text is Brazilian Portuguese. Buttons start with a verb ("Mover 12 imagens").
Progress ends with "…". Confirmations name the object, the destination and whether it can be
undone. Never imply the signed-in person is the owner.
