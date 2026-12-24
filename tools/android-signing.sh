#!/usr/bin/env bash
# Creates the one signing key every Olympus update must share and stores it as a repository secret.
# Run it once, on your own machine or in a Codespace. Needs a JDK (keytool) and gh signed in with "repo" scope.
set -euo pipefail

repo="${1:-indiolibanes/Olympus}"
dir="${OLYMPUS_SIGNING_DIR:-$HOME/olympus-signing}"
store="$dir/olympus.keystore"

command -v keytool >/dev/null || { echo "Install a JDK first (keytool is missing)."; exit 1; }
command -v gh >/dev/null || { echo "Install the GitHub CLI first (gh is missing)."; exit 1; }

# A Codespace's built-in token cannot write secrets; sign in with your own account there.
if [ -n "${CODESPACES:-}" ]; then
  unset GITHUB_TOKEN GH_TOKEN
  gh auth status >/dev/null 2>&1 || gh auth login --hostname github.com --web --scopes repo
fi

mkdir -p "$dir" && chmod 700 "$dir"
if [ -f "$store" ]; then
  echo "Reusing the existing key at $store."
else
  # The alias and passwords are Android's debug defaults, which the build expects; the file is the secret.
  keytool -genkeypair -keystore "$store" -storetype PKCS12 -storepass android -keypass android \
    -alias androiddebugkey -keyalg RSA -keysize 4096 -validity 10000 -dname "CN=Olympus"
  chmod 600 "$store"
fi

base64 < "$store" | tr -d '\n' | gh secret set ANDROID_KEYSTORE_B64 --repo "$repo"

echo
echo "Secret stored. Keep a private copy of $store: losing it means uninstalling the app again."
echo "Never commit it or paste it in a chat."
