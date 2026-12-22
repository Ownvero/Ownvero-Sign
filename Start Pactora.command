#!/bin/sh
# Pick a compatible local Node without changing the user's default shell or version.
set -eu
cd -P "$(dirname "$0")"
compatible() {
  [ -x "$1" ] && "$1" -e 'const [major, minor] = process.versions.node.split(".").map(Number)
    process.exit(major > 22 || (major === 22 && minor >= 22) ? 0 : 1)' 2>/dev/null
}
runtime=$(command -v node || true)
if ! compatible "$runtime"; then
  runtime=""
  for candidate in "${NVM_DIR:-$HOME/.nvm}"/versions/node/v*/bin/node \
    /opt/homebrew/opt/node@22/bin/node /opt/homebrew/bin/node \
    /usr/local/opt/node@22/bin/node /usr/local/bin/node /usr/bin/node
  do
    if compatible "$candidate" && [ -x "$(dirname "$candidate")/npm" ]; then
      runtime=$candidate
      break
    fi
  done
fi
if [ -z "$runtime" ]; then
  echo 'Install Node.js 22.22 or newer with npm. See docs/LOCAL.md.' >&2
  exit 1
fi
PATH="$(dirname "$runtime"):$PATH"
export PATH
echo "Using Node.js $("$runtime" --version) for Ownvero Sign."
exec "$runtime" scripts/start-local.mjs "$@"
