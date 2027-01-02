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

## Automatic publication

Two boolean properties publish a note, with no review step:

```yaml
horologiarius: true
portfolio: false
```

- `true` publishes the note to that site two minutes after the last edit, and keeps it updated. A missing
  `title`, `description`, `pubDate`, `type` or `language` is filled from the file name, the first paragraph,
  the day, `Note` and `pt-BR`.
- `false` removes what Scrinium published there. A note without the property is never touched.
- A file on the site that Scrinium did not publish is never overwritten.
- Obsidian comments are left out, and wikilinks and links to vault files become plain text.
- Horologiarius needs at least 300 characters of text, because its build refuses shorter feed entries.
- Local attachments, HTML and imported
  notes are refused. Deleting a note does not remove it from a site: set the property to `false` first.

Needs a fine-grained GitHub token with Contents write on both repositories. The command
**Publicar a nota agora** skips the wait. Private and Share still go through the reviewed publication.

## Parallaxis

A note with `parallaxis: <slug>` edits a text that is already published there. Both actions are commands:

- **Trazer o texto da Parallaxis** fills a note that has only properties with the text on the site.
- **Atualizar na Parallaxis** replaces the body on the site and sets `updated`. A `title`, `subtitle` or
  `description` in the note also replaces the site's; the cover, translation and other properties stay.

A translation is a separate text with its own slug. If the text changed on the site since this device
last read or sent it, nothing is sent. New texts are still created by pull request.

## Files

`rhea-drive-backup/` is the built plugin as delivered by its owner. Since 0.5.3 it is edited here: the
restore errors are shown as written and a first-run guide was added. Since 0.5.4 a deletion or rename made on one
side is applied on the other (to the vault's `.trash`) instead of coming back as a conflict. Since 0.5.5 a failed sync says why and names the file, and a confirmed one shows its profile. Since 0.5.6 the `horologiarius` and `portfolio`
properties publish a note automatically. Since 0.5.7 two commands fetch and update a
Parallaxis text. A new delivery must keep these changes.
`licenses/` holds the notices of the bundled libraries.
