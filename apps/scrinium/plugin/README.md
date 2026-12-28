# Scrinium for Obsidian

Encrypted vault backup and sync through Google Drive. The plugin ID is `rhea-drive-backup`.

## Install

1. Download `scrinium-<version>.zip` from the release and unzip it into `<vault>/.obsidian/plugins/`.
   You should get `<vault>/.obsidian/plugins/rhea-drive-backup/` with `main.js`, `manifest.json` and `styles.css`.
2. In Obsidian 1.11.4 or later, enable **Scrinium** under Community plugins.
3. In its settings, connect Google and prepare the vault, or link an existing recovery key.
   Keep the recovery key in a password manager: without it the backups cannot be read.

Keep an independent copy of the vault while this is a pre-release. The automated tests use synthetic data;
a physical Android device has not been qualified.

## Files

`rhea-drive-backup/` is the built plugin as delivered by its owner. Since 0.5.3 it is edited here: the
restore errors are shown as written and a first-run guide was added. Since 0.5.4 a deletion or rename made on one
side is applied on the other (to the vault's `.trash`) instead of coming back as a conflict. Since 0.5.5 a failed sync says why and names the file, and a confirmed one shows its profile. A new delivery must keep these changes.
`licenses/` holds the notices of the bundled libraries.
