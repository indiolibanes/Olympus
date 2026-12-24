#!/usr/bin/env bash
# Provisions an existing, owner-controlled signing key exactly once. Never creates or rotates a key.
set -euo pipefail
umask 077

repo="${1:-indiolibanes/Olympus}"
dir="${OLYMPUS_SIGNING_DIR:-$HOME/olympus-signing}"
store="$dir/olympus.keystore"

command -v keytool >/dev/null || { echo "Install a JDK first (keytool is missing)." >&2; exit 1; }
command -v gh >/dev/null || { echo "Install the GitHub CLI first (gh is missing)." >&2; exit 1; }

# Failure to read secret metadata must not be treated as an empty list.
require_absent_secret() {
  local names
  names="$(gh secret list --repo "$repo" --json name --jq '.[].name')" || {
    echo "Cannot verify repository secrets. Authenticate gh with an authorized account first." >&2
    exit 1
  }
  if grep -Fxq ANDROID_KEYSTORE_B64 <<< "$names"; then
    echo "ANDROID_KEYSTORE_B64 already exists. Refusing to replace it." >&2
    exit 1
  fi
}

require_absent_secret
if [[ ! -f "$store" ]]; then
  echo "No existing keystore at $store. Restore the original owner-controlled key; this script will not generate one." >&2
  exit 1
fi
# A certificate-only entry is not enough to sign APKs.
keytool -list -v -keystore "$store" -storepass android -alias androiddebugkey |
  grep -F 'PrivateKeyEntry' >/dev/null || {
    echo "The keystore does not contain the required signing key." >&2
    exit 1
  }
keytool -list -keystore "$store" -storepass android -alias androiddebugkey
echo "Verify this certificate matches the installed build (if any)."
read -r -p "Type PROVISION to store this existing key in $repo: " answer
[[ "$answer" == PROVISION ]] || { echo "Cancelled."; exit 1; }
# Recheck immediately before the write; GitHub does not provide create-only secret writes.
require_absent_secret
base64 < "$store" | tr -d '\n' | gh secret set ANDROID_KEYSTORE_B64 --repo "$repo"
echo "Secret stored. Preserve the original key privately; never commit or share it."
