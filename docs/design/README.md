# Olympus design system

One visual language for the web workspace and the Android app. This folder refines what already
exists; it adds no features and changes no application code. Implementation follows
[the plan](implementation-plan.md).

| Document | Use it for |
| --- | --- |
| [audit.md](audit.md) | What is inconsistent today, with evidence |
| [tokens.json](tokens.json) | Source of truth for colour, type, space, shape and motion |
| [components.md](components.md) | Shared anatomy and states |
| [motion.md](motion.md) | Motion design on both platforms |
| [web.md](web.md) | Web changes, file by file |
| [android.md](android.md) | Kotlin changes, file by file |
| [implementation-plan.md](implementation-plan.md) | Branch order, acceptance and owner decisions |
| [android-kit/](android-kit/) | Reference Kotlin for the motion patterns |
| [dist/](dist/) | Generated CSS, Kotlin and Android resources, ready to copy |

Brand marks stay defined in [the identity guide](../brand/IDENTITY.md).

## Principles

1. **One product.** A module reads as the same product on web and Android: same palette, type,
   shape and wording.
2. **The base tone is the workspace; a module palette is a place.** Floresta, Terra and Marfim
   apply to the workspace. Telegram, MEGA, Íris and Meu Drive keep their own palettes. Components
   never change with the palette, only their colour values.
3. **One primary action per area.** Secondary actions are outlined, navigation is text,
   destructive actions use the danger colour and ask for confirmation.
4. **Motion explains a change.** It never delays reading or input, and it stops when the system
   asks for reduced motion.
5. **State is text first.** Colour and animation support a written status; they never replace it.

## Canonical choices

- Colours come from the web tones and module pages. Android keeps its own shapes, control size,
  gradients, themed dialogs and platform behaviour.
- Headings are EB Garamond 400, interface text is Atkinson Hyperlegible, technical labels are
  IBM Plex Mono. Source Serif is retired.
- Corners: 6 tag, 12 control, 16 surface, 20 dialog, pill. These extend the Android alpha shapes.
- Durations: 100 press, 120 exit, 160 fast, 220 standard, 350 large (milliseconds).

## Changing a token

Edit `tokens.json`, then:

```sh
node docs/design/tools/build-tokens.mjs
node docs/design/tools/build-tokens.mjs --check
```

The check fails on stale generated files and on any text pair below 4.5:1 (outlines: 3:1).
`--board <file>` also writes a self-contained visual board for review.
