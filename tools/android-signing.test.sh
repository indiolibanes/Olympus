#!/usr/bin/env bash
# All commands and files here are synthetic; the real CLI is never contacted.
set -euo pipefail
subject="$(cd "$(dirname "$0")" && pwd)/android-signing.sh"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/bin" "$tmp/key"
export PATH="$tmp/bin:$PATH" OLYMPUS_SIGNING_DIR="$tmp/key"
export CALLS="$tmp/calls" SECRET_MODE=absent
cat > "$tmp/bin/gh" <<'MOCK'
#!/usr/bin/env bash
set -eu
if [[ "$1 $2" == 'secret list' ]]; then
  echo list >> "$CALLS"
  case "$SECRET_MODE" in
    exists) echo ANDROID_KEYSTORE_B64;;
    denied) exit 1;;
    race) [[ "$(grep -c '^list$' "$CALLS")" != 2 ]] || echo ANDROID_KEYSTORE_B64;;
  esac
elif [[ "$1 $2" == 'secret set' ]]; then
  echo set >> "$CALLS"
  cat >/dev/null
else
  exit 80
fi
MOCK
cat > "$tmp/bin/keytool" <<'MOCK'
#!/usr/bin/env bash
[[ "$1" == -list ]] || exit 81
echo "Entry type: PrivateKeyEntry"
MOCK
chmod +x "$tmp/bin/"*
test_refusal() {
  : > "$CALLS"
  if printf 'PROVISION\n' | "$subject" example/repository > "$tmp/output" 2>&1; then
    echo "Expected refusal: $SECRET_MODE" >&2
    exit 1
  fi
  ! grep -qx set "$CALLS"
}
SECRET_MODE=absent test_refusal
test ! -e "$tmp/key/olympus.keystore"
printf 'synthetic fixture' > "$tmp/key/olympus.keystore"
SECRET_MODE=exists test_refusal
SECRET_MODE=denied test_refusal
SECRET_MODE=race test_refusal
: > "$CALLS"
printf 'PROVISION\n' | "$subject" example/repository
test "$(grep -cx set "$CALLS")" = 1
echo 'Signing provisioning checks passed.'
