"""Build the Olympus surface of the Scrinium Scriptorium."""
from pathlib import Path
import shutil
import sys
import json
import os
import re

HERE = Path(__file__).resolve().parent
SOURCE = HERE.parent / "web"
out = Path(sys.argv[1]).resolve()
assert not out.exists(), "Use a fresh assets directory"
root = out / "rhea/scrinium"
web = root / "web"
web.mkdir(parents=True)
for name in ("index.html", "landing.css"):
    shutil.copyfile(HERE / name, root / name)
shutil.copyfile(HERE / "scrinium.svg", root / "scrinium.svg")
files = ("theme.js", "scriptorium.css", "runtime.js", "session.js", "blocks.js", "editor.js",
         "real-transport.js", "google-config.js", "editorial.js", "scriptorium-editor.js",
         "scriptorium-inspector.js", "scriptorium.js")
for name in files:
    shutil.copyfile(SOURCE / name, web / name)
shutil.copytree(SOURCE / "licenses", web / "licenses")
shutil.copytree(SOURCE / "fonts", web / "fonts")

def once(text, old, new):
    assert text.count(old) == 1, f"Build adapter changed: {old}"
    return text.replace(old, new)

# Deployment configuration is supplied externally, never committed.
synthetic = "--synthetic" in sys.argv[2:]
client = "synthetic-preview.apps.googleusercontent.com" if synthetic else os.environ["SCRINIUM_OAUTH_CLIENT_ID"]
default = "" if synthetic else os.environ.get("SCRINIUM_DEFAULT_VAULT", "")
assert re.fullmatch(r"[A-Za-z0-9_-]+\.apps\.googleusercontent\.com", client)
(web / "google-config.js").write_text(
    "const scriniumOAuthClientId = " + json.dumps(client) + ";\n" +
    "const scriniumDefaultVaultName = " + json.dumps(default) + ";\n")
shutil.copyfile(SOURCE / "vault.js", web / "vault.js")
html = (SOURCE / "vault.html").read_text()
html = once(html, '<strong>Scriptorium</strong>', '<a class="olympus-home" href="/rhea/scrinium/" aria-label="Scrinium · voltar à área inicial">Scrinium</a><strong>Scriptorium</strong>')
html = once(html, '<link rel="stylesheet" href="scriptorium.css?v=0600">', '<link rel="stylesheet" href="scriptorium.css?v=0600"><link rel="stylesheet" href="olympus.css">')
html = once(html, '<link rel="stylesheet" href="olympus.css">', '<link rel="stylesheet" href="olympus.css"><link rel="icon" href="../scrinium.svg?v=3" type="image/svg+xml">')
(web / "index.html").write_text(html)
(web / "olympus.css").write_text(".olympus-home{display:inline-flex;align-items:center;padding:.2rem .65rem;border-radius:99rem;background:#6f55c9;color:#fff;font-size:.875rem;text-decoration:none}.olympus-home:hover{background:#5d44b4}.olympus-home:focus-visible{outline:2px solid currentColor;outline-offset:4px}.brand-text{min-width:0;grid-template-columns:auto auto;justify-content:start;align-items:baseline;column-gap:.75rem;row-gap:.15rem}.brand-text strong{font-size:.875rem;padding:.2rem .65rem;border:1px solid var(--accent);border-radius:99rem;background:var(--accent-soft);color:var(--accent)}.brand-text .vault-label{grid-column:1/-1}\n")
