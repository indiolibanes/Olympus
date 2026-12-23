// Generates the ready-to-copy web and Android files from ../tokens.json and checks contrast.
//   node docs/design/tools/build-tokens.mjs            write docs/design/dist
//   node docs/design/tools/build-tokens.mjs --check    fail if dist is stale or a contrast pair fails
//   node docs/design/tools/build-tokens.mjs --board <file>   also write a self-contained visual board
// No dependencies.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tokens = JSON.parse(readFileSync(join(root, 'tokens.json'), 'utf8'));
const { color, motion, space, radius, type, size, zIndex } = tokens;

const HEADER = 'Generated from docs/design/tokens.json by docs/design/tools/build-tokens.mjs. Do not edit.';
const kebab = (key) => key.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
const snake = (key) => kebab(key).replaceAll('-', '_');
const pascal = (key) => key[0].toUpperCase() + key.slice(1);
const rem = (px) => `${+(px / 16).toFixed(4)}rem`;
const entries = Object.entries;

// Every palette, flat: base tones first, then module x mode.
const palettes = [
  ...entries(color.themes).map(([name, value]) => ({ name, mode: name === 'marfim' ? 'light' : 'dark', value })),
  ...entries(color.modules).flatMap(([module, modes]) =>
    entries(modes).map(([mode, value]) => ({ name: `${module}${pascal(mode)}`, module, mode, value }))),
];

/* ---------- contrast ---------- */
const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const s = parseInt(hex.slice(i, i + 2), 16) / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

function contrastRows() {
  const rows = [];
  for (const { name, mode, value: p } of palettes) {
    const status = color.status[mode];
    const pairs = [
      ...['textPrimary', 'textHeading', 'textMuted', 'accent'].flatMap((fg) =>
        ['bg', 'surface'].map((bg) => [fg, bg, p[fg], p[bg], 4.5])),
      ['onAccent', 'accent', p.onAccent, p.accent, 4.5],
      ['onAccent', 'accentHover', p.onAccent, p.accentHover, 4.5],
      ['onAccentContainer', 'accentContainer', p.onAccentContainer, p.accentContainer, 4.5],
      ...entries(status).map(([key, value]) => [`status.${key}`, 'surface', value, p.surface, 4.5]),
      ['outline', 'surface', p.outline, p.surface, 3],
    ];
    for (const [fg, bg, a, b, min] of pairs) rows.push({ name, fg, bg, ratio: ratio(a, b), min });
  }
  for (const [module, hue] of entries(color.navHue)) {
    rows.push({ name: 'nav', fg: 'white', bg: module, ratio: ratio('#ffffff', hue), min: 4.5 });
  }
  return rows;
}

/* ---------- web ---------- */
function webCss() {
  const block = (selector, value, mode) =>
    `${selector} {\n  color-scheme: ${mode};\n${entries(value).map(([k, v]) => `  --color-${kebab(k)}: ${v};`).join('\n')}\n}\n`;
  const status = (value) => entries(value).map(([k, v]) => `  --color-${k}: ${v};`).join('\n');
  const parts = [`/* ${HEADER} */`];
  for (const [name, value] of entries(color.themes)) {
    const selector = name === 'floresta' ? `:root,\nhtml[data-tone='floresta']` : `html[data-tone='${name}']`;
    parts.push(block(selector, value, name === 'marfim' ? 'light' : 'dark'));
  }
  for (const [module, modes] of entries(color.modules)) {
    const page = module === 'drive' ? 'gdrive' : module;
    parts.push(block(`html[data-rhea-page='${page}']:not([data-tone='marfim'])`, modes.dark, 'dark'));
    parts.push(block(`html[data-rhea-page='${page}'][data-tone='marfim']`, modes.light, 'light'));
  }
  parts.push(`:root {\n${status(color.status.dark)}\n}\nhtml[data-tone='marfim'] {\n${status(color.status.light)}\n}\n`);

  const vars = [];
  for (const [step, px] of entries(space)) vars.push(`--space-${step}: ${rem(px)};`);
  for (const [name, px] of entries(radius)) vars.push(`--radius-${name}: ${name === 'pill' ? '999px' : rem(px)};`);
  for (const [name, role] of entries(type)) {
    const [wide, narrow] = role.size;
    vars.push(`--type-${kebab(name)}-size: ${wide === narrow ? rem(wide) : `clamp(${rem(narrow)}, ${rem(narrow)} + ${+((wide - narrow) / 8.8).toFixed(3)}vw, ${rem(wide)})`};`);
    vars.push(`--type-${kebab(name)}-line: ${+(role.line[0] / role.size[0]).toFixed(3)};`);
  }
  vars.push(`--control-min: ${size.controlMin.web}px;`, `--focus-width: ${size.focusWidth}px;`, `--focus-offset: ${size.focusOffset}px;`);
  for (const [name, value] of entries(zIndex)) vars.push(`--z-${name}: ${value};`);
  for (const [name, ms] of entries(motion.duration)) vars.push(`--motion-${name}: ${ms}ms;`);
  for (const [name, ms] of entries(motion.loop)) vars.push(`--motion-loop-${name}: ${ms}ms;`);
  for (const [name, b] of entries(motion.easing)) vars.push(`--motion-ease-${name}: cubic-bezier(${b.join(', ')});`);
  vars.push(`--motion-rise: ${rem(motion.distance.rise)};`, `--motion-stagger: ${motion.stagger.step}ms;`);
  parts.push(`:root {\n${vars.map((v) => '  ' + v).join('\n')}\n}\n`);
  return parts.join('\n');
}

/* ---------- Android ---------- */
const argb = (hex) => `0xFF${hex.slice(1).toUpperCase()}.toInt()`;

function kotlinTokens() {
  const fields = Object.keys(color.themes.floresta);
  const palette = ({ name, value, mode }) =>
    `    val ${name} = OlympusColors(\n${fields.map((f) => `        ${f} = ${argb(value[f])},`).join('\n')}\n` +
    entries(color.status[mode]).map(([k, v]) => `        ${k} = ${argb(v)},`).join('\n') + '\n    )';
  const constants = (name, object, unit = '') =>
    `internal object ${name} {\n${entries(object).map(([k, v]) =>
      `    const val ${snake(/^\d/.test(k) ? 's' + k : k).toUpperCase()} = ${v}${unit}`).join('\n')}\n}`;
  return `// ${HEADER}
package org.rhea.workspace

internal data class OlympusColors(
${[...fields, ...Object.keys(color.status.dark)].map((f) => `    val ${f}: Int,`).join('\n')}
)

internal object OlympusPalettes {
${palettes.map(palette).join('\n')}
}

/** dp */
${constants('OlympusSpace', space)}

/** dp */
${constants('OlympusRadius', radius)}

/** milliseconds */
${constants('OlympusDuration', motion.duration, 'L')}

/** milliseconds per cycle */
${constants('OlympusLoop', motion.loop, 'L')}

internal object OlympusSize {
    const val CONTROL_MIN = ${size.controlMin.android}
    const val ICON = ${size.icon}
    const val ICON_LARGE = ${size.iconLarge}
    const val FOCUS_WIDTH = ${size.focusWidth}
    const val BORDER = ${size.border}
}

internal object OlympusDistance {
    /** dp */
    const val RISE = ${motion.distance.rise}
    const val DIALOG_SCALE = ${motion.distance.dialogScale}f
    const val PRESS_SCALE = ${motion.distance.pressScale}f
    const val STAGGER_MS = ${motion.stagger.step}L
    const val STAGGER_MAX = ${motion.stagger.maxItems}
}
`;
}

function androidValues() {
  const lines = [];
  for (const { name, value } of palettes) {
    for (const [key, hex] of entries(value)) lines.push(`<color name="olympus_${snake(name)}_${snake(key)}">${hex.toUpperCase()}</color>`);
  }
  for (const [step, px] of entries(space)) lines.push(`<dimen name="olympus_space_${step}">${px}dp</dimen>`);
  for (const [name, px] of entries(radius)) lines.push(`<dimen name="olympus_radius_${name}">${px}dp</dimen>`);
  for (const [name, role] of entries(type)) lines.push(`<dimen name="olympus_type_${snake(name)}">${role.size[1]}sp</dimen>`);
  for (const [name, ms] of entries(motion.duration)) lines.push(`<integer name="olympus_duration_${name}">${ms}</integer>`);
  return `<?xml version="1.0" encoding="utf-8"?>\n<!-- ${HEADER} -->\n<resources>\n${lines.map((l) => '    ' + l).join('\n')}\n</resources>\n`;
}

const interpolator = (b) => `<?xml version="1.0" encoding="utf-8"?>
<!-- ${HEADER} -->
<pathInterpolator xmlns:android="http://schemas.android.com/apk/res/android"
    android:controlX1="${b[0]}" android:controlY1="${b[1]}"
    android:controlX2="${b[2]}" android:controlY2="${b[3]}" />
`;

function dialogAnim(enter) {
  const ms = enter ? '@integer/olympus_duration_standard' : '@integer/olympus_duration_exit';
  const scale = motion.distance.dialogScale;
  const [from, to] = enter ? [scale, 1] : [1, scale];
  return `<?xml version="1.0" encoding="utf-8"?>
<!-- ${HEADER} -->
<set xmlns:android="http://schemas.android.com/apk/res/android"
    android:interpolator="@interpolator/olympus_${enter ? 'enter' : 'exit'}">
    <alpha android:fromAlpha="${enter ? 0.65 : 1}" android:toAlpha="${enter ? 1 : 0}" android:duration="${ms}" />
    <scale android:fromXScale="${from}" android:toXScale="${to}" android:fromYScale="${from}" android:toYScale="${to}"
        android:pivotX="50%" android:pivotY="50%" android:duration="${ms}" />
</set>
`;
}

/* Android keeps its own conventions; only the colour values come from the web palettes.
   Index order is the value of the `olympusSkin` theme attribute. */
const skins = [
  { skin: 'RHEA', style: 'RheaAlpha', palette: 'floresta' },
  { skin: 'IRIS', style: 'RheaAlphaIris', palette: 'irisDark' },
  { skin: 'MEGA', style: 'RheaAlphaMega', palette: 'megaDark' },
  { skin: 'TELEGRAM', style: 'RheaAlphaTelegram', palette: 'telegramDark' },
  { skin: 'DRIVE', style: 'RheaAlphaDrive', palette: 'driveDark' },
];
const skinFields = {
  background: 'bg', card: 'surface', rule: 'outline', text: 'textPrimary', muted: 'textMuted',
  accent: 'accent', onAccent: 'onAccent', glow: 'surfaceContainerHigh', deepGlow: 'surfaceContainer',
};
const paletteNamed = (name) => palettes.find((p) => p.name === name).value;

function alphaSkin() {
  return `// ${HEADER}
package org.rhea.workspace

/** One skin per module. Colours follow the web palettes; the order matches R.attr.olympusSkin. */
internal enum class AlphaSkin(
${Object.keys(skinFields).map((f) => `    val ${f}: Int,`).join('\n')}
) {
${skins.map(({ skin, palette }) => `    ${skin}(
${Object.entries(skinFields).map(([field, token]) => `        ${field} = OlympusPalettes.${palette}.${token},`).join('\n')}
    )`).join(',\n')};

    companion object {
        fun fromIndex(index: Int): AlphaSkin = entries.getOrElse(index) { RHEA }
    }
}
`;
}

function styles() {
  const color = (name, token) => `@color/olympus_${snake(name)}_${snake(token)}`;
  const item = (name, value) => `        <item name="${name}">${value}</item>`;
  const blocks = skins.flatMap(({ style, palette }, index) => {
    const base = style === 'RheaAlpha';
    const dialog = `${style}Dialog`;
    const screen = [
      ...['windowBackground', 'statusBarColor', 'navigationBarColor'].map((n) => item(`android:${n}`, color(palette, 'bg'))),
      item('android:colorAccent', color(palette, 'accent')),
      item('android:alertDialogTheme', `@style/${dialog}`),
      item('olympusSkin', index),
    ];
    const popup = [
      item('android:colorBackground', color(palette, 'surface')),
      item('android:colorBackgroundFloating', color(palette, 'surface')),
      item('android:colorAccent', color(palette, 'accent')),
      item('android:textColorPrimary', color(palette, 'textPrimary')),
      item('android:textColorSecondary', color(palette, 'textMuted')),
      ...(base ? [item('android:windowAnimationStyle', '@style/OlympusDialogMotion')] : []),
    ];
    return [
      `    <style name="${style}" parent="${base ? 'android:style/Theme.Material.NoActionBar' : 'RheaAlpha'}">\n${screen.join('\n')}\n    </style>`,
      `    <style name="${dialog}" parent="${base ? 'android:style/Theme.Material.Dialog.Alert' : 'RheaAlphaDialog'}">\n${popup.join('\n')}\n    </style>`,
    ];
  });
  return `<?xml version="1.0" encoding="utf-8"?>
<!-- ${HEADER} -->
<resources>
    <style name="RheaWindow" parent="android:style/Theme.Material.NoActionBar">
        <item name="android:windowBackground">#0e0d0a</item>
        <item name="android:windowActionModeOverlay">true</item>
    </style>
${blocks.join('\n')}
    <style name="OlympusDialogMotion" parent="android:style/Animation.Dialog">
        <item name="android:windowEnterAnimation">@anim/olympus_dialog_enter</item>
        <item name="android:windowExitAnimation">@anim/olympus_dialog_exit</item>
    </style>
</resources>
`;
}

const attrs = `<?xml version="1.0" encoding="utf-8"?>
<!-- ${HEADER} -->
<resources>
    <attr name="olympusSkin" format="integer" />
</resources>
`;

/* ---------- visual board ---------- */
function board() {
  const fonts = resolve(root, '../../apps/web/src/assets/fonts');
  const face = (family, file, weight) => `@font-face{font-family:'${family}';font-weight:${weight};` +
    `src:url(data:font/woff${file.endsWith('2') ? '2' : ''};base64,${readFileSync(join(fonts, file)).toString('base64')})}`;
  const faces = [
    face('EB Garamond', 'open/eb-garamond/eb-garamond-latin-400-normal.woff2', 400),
    face('Atkinson Hyperlegible', 'atkinson-regular.woff', 400),
    face('Atkinson Hyperlegible', 'atkinson-bold.woff', 700),
    face('IBM Plex Mono', 'open/ibm-plex-mono/ibm-plex-mono-latin-400-normal.woff2', 400),
  ].join('');
  const titles = { floresta: 'Floresta', terra: 'Terra', marfim: 'Marfim' };
  const moduleTitles = { telegram: 'Telegram', mega: 'MEGA', iris: 'Íris', drive: 'Meu Drive' };
  const card = ({ name, module, mode, value: p }) => {
    const s = color.status[mode];
    const title = module ? `${moduleTitles[module]} · ${mode === 'dark' ? 'escuro' : 'claro'}` : titles[name];
    const vars = entries(p).map(([k, v]) => `--${kebab(k)}:${v}`).join(';');
    return `<article style="${vars}"><p class="eyebrow">${module ? 'Módulo' : 'Tom'}</p><h3>${title}</h3>
<p class="muted">Organize arquivos sem perder o lugar.</p>
<div class="row"><button class="primary">Ação principal</button><button class="secondary">Secundária</button></div>
<label>Campo<input value="Buscar no Drive"></label>
<ul><li>Caderno de órbita.zip<span>ZIP · 61 MB</span></li></ul>
<p class="status"><span style="color:${s.success}">● Salvo</span><span style="color:${s.warning}">● Aguardando</span><span style="color:${s.danger}">● Falhou</span></p>
<div class="swatches">${['bg', 'surface', 'surfaceContainer', 'accent', 'outline', 'textPrimary'].map((k) => `<i title="${k} ${p[k]}" style="background:${p[k]}"></i>`).join('')}</div></article>`;
  };
  const motionDemo = entries(motion.duration).map(([name, ms]) => {
    const ease = motion.easing[name === 'exit' ? 'exit' : 'enter'];
    return `<div class="track"><code>${name} ${ms}ms</code><b style="transition:transform ${ms}ms cubic-bezier(${ease.join(',')})"></b></div>`;
  }).join('');
  const typeDemo = entries(type).map(([name, role]) =>
    `<p style="font:${role.weight} ${role.size[0]}px/${role.line[0]}px '${tokens.font[role.font].family}'"><code>${name} ${role.size[0]}/${role.size[1]}</code> Olympus · Íris</p>`).join('');
  return `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Olympus · quadro visual</title><style>${faces}
*{box-sizing:border-box}body{margin:0;padding:24px;background:#0e2a21;color:#f1e8d2;font:16px/1.5 'Atkinson Hyperlegible',sans-serif}
h1,h2,h3{font-family:'EB Garamond',serif;font-weight:400;margin:0;color:var(--text-heading,#faf7f0)}h2{margin:32px 0 12px;font-size:28px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px}
article{padding:16px;border:1px solid var(--outline-variant);border-radius:${radius.surface}px;background:var(--surface);color:var(--text-primary);display:grid;gap:8px}
article p{margin:0}.eyebrow{font:12px 'IBM Plex Mono';letter-spacing:.13em;text-transform:uppercase;color:var(--accent)}.muted,li span{color:var(--text-muted)}
.row{display:flex;gap:8px;flex-wrap:wrap}button{font:700 15px 'Atkinson Hyperlegible';min-height:44px;padding:0 16px;border-radius:${radius.control}px;cursor:pointer;transition:background-color ${motion.duration.fast}ms,scale ${motion.duration.press}ms}
button:active{scale:${motion.distance.pressScale}}:focus-visible{outline:${size.focusWidth}px solid var(--accent,#e9c75b);outline-offset:${size.focusOffset}px}
.primary{border:1px solid var(--accent);background:var(--accent);color:var(--on-accent)}.primary:hover{background:var(--accent-hover)}
.secondary{border:1px solid var(--outline);background:transparent;color:var(--text-primary)}.secondary:hover{background:var(--surface-container)}
label{display:grid;gap:4px;font-weight:700;font-size:14px}input{font:16px 'Atkinson Hyperlegible';min-height:44px;padding:0 12px;border-radius:${radius.control}px;border:1px solid var(--outline);background:var(--bg);color:var(--text-primary)}
ul{list-style:none;margin:0;padding:0}li{display:flex;justify-content:space-between;gap:8px;padding:10px 0;border-block:1px solid var(--outline-variant)}li span{font:12px 'IBM Plex Mono'}
.status{display:flex;gap:12px;font-size:14px}.swatches{display:flex;gap:4px}.swatches i{width:28px;height:28px;border-radius:${radius.tag}px;border:1px solid var(--outline)}
code{font:12px 'IBM Plex Mono';display:inline-block;min-width:130px;opacity:.8}.track{display:flex;align-items:center}.track b{width:28px;height:28px;border-radius:50%;background:#e9c75b}
body.play .track b{transform:translateX(min(50vw,360px))}
@media(prefers-reduced-motion:reduce){*{transition:none!important}}</style>
<h1 style="font-size:48px">Olympus</h1><p>Quadro visual gerado a partir de tokens.json.</p>
<h2>Tons do workspace</h2><div class="grid">${palettes.filter((p) => !p.module).map(card).join('')}</div>
<h2>Paletas por módulo</h2><div class="grid">${palettes.filter((p) => p.module).map(card).join('')}</div>
<h2>Tipografia</h2>${typeDemo}
<h2>Movimento</h2><p><button class="secondary" style="--text-primary:#f1e8d2;--outline:#6f8a76" onclick="document.body.classList.toggle('play')">Reproduzir</button></p>${motionDemo}
</html>`;
}

/* ---------- run ---------- */
const outputs = {
  'dist/web/olympus-tokens.css': webCss(),
  'dist/android/java/OlympusTokens.kt': kotlinTokens(),
  'dist/android/java/AlphaSkin.kt': alphaSkin(),
  'dist/android/res/values/olympus_tokens.xml': androidValues(),
  'dist/android/res/values/styles.xml': styles(),
  'dist/android/res/values/attrs.xml': attrs,
  'dist/android/res/interpolator/olympus_enter.xml': interpolator(motion.easing.enter),
  'dist/android/res/interpolator/olympus_exit.xml': interpolator(motion.easing.exit),
  'dist/android/res/interpolator/olympus_move.xml': interpolator(motion.easing.move),
  'dist/android/res/anim/olympus_dialog_enter.xml': dialogAnim(true),
  'dist/android/res/anim/olympus_dialog_exit.xml': dialogAnim(false),
};

const args = process.argv.slice(2);
const check = args.includes('--check');
let failed = false;
for (const [path, content] of entries(outputs)) {
  const file = join(root, path);
  if (check) {
    let current = null;
    try { current = readFileSync(file, 'utf8'); } catch { /* missing counts as stale */ }
    if (current !== content) { console.error(`stale: ${path}`); failed = true; }
  } else {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
}
const rows = contrastRows();
const failures = rows.filter((row) => row.ratio < row.min);
for (const row of failures) console.error(`contrast: ${row.name} ${row.fg} on ${row.bg} = ${row.ratio.toFixed(2)} (needs ${row.min})`);
console.log(`${rows.length} contrast pairs, ${failures.length} below minimum; ${Object.keys(outputs).length} files ${check ? 'checked' : 'written'}`);

const boardAt = args.indexOf('--board');
if (boardAt >= 0) writeFileSync(resolve(args[boardAt + 1]), board());
if (failed || failures.length) process.exit(1);
