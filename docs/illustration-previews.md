# Illustration previews for assistants

An approved assistant can browse the owner's `Illusts` folder and look at reduced copies of its images, to choose by
composition, subject, style or screen shape.

| Tool | What it returns |
| --- | --- |
| `iris_search_illustrations` | Folders and images inside `Illusts`: by folder, or by the start of a word in the name. Images carry their original width, height and size. |
| `iris_preview_illustration` | One image, at most 768 px on its long side and 600 KiB, as MCP image content. |

## Permission

It is off for every connection, including those that already exist. The owner turns it on per connection in Olympus,
under **Assistentes conectados** → **Permitir ver ilustrações**, and can turn it off there at any time. Revoking the
connection also ends it. No OAuth scope changes.

## What it uses, and its limits

It reuses the full Drive connection made in Olympus (Meu Drive). That credential can write to the whole Drive, so the
limits are enforced by the gateway, not by Google:

- only `GET` requests to the Drive API, plus the thumbnail from `lh3.googleusercontent.com`;
- every file is checked to be inside `Illusts` before it is listed or shown;
- only the private owner, on a persistent connection of the same Google account;
- no original, download link, share link or change to a file.

A preview is sent to the assistant's provider, like any image attached to a conversation. Cropping or resizing to a
phone screen is not done by these tools.

## Setup

1. Apply `mcp-gateway/0009_illustration_previews.sql` to the gateway D1 database.
2. On the MCP Worker, set `RHEA_FULL_DRIVE=true`, `RHEA_FULL_DRIVE_OWNER_SUB`, `RHEA_FULL_DRIVE_CLIENT_ID` and
   `RHEA_FULL_DRIVE_CLIENT_SECRET`, with the values the Pages project already uses.
3. Turn the permission on for a connection and refresh the connector's tools in the assistant.

Real Google thumbnail responses and each assistant's handling of image results need to be confirmed after setup.
