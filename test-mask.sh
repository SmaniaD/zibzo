#!/usr/bin/env bash
# Try the `mask` branch without touching this checkout.
# Usage (from the repo root):  ./test-mask.sh [--test] [--port N] [--no-open]
#   --test     also run unit + smoke tests (npm test, npm run test:smoke) in colab/
#   --port N   first port to try (default 8001; the next free one is used)
#   --no-open  do not open the browser
# The branch is checked out (detached) in a git worktree next to this repo:
# ../zibzo-mask. It is updated to origin/mask on each run, unless it has
# uncommitted changes (then it is left as is).
set -euo pipefail

BRANCH=mask
ROOT="$(cd "$(dirname "$0")" && git rev-parse --show-toplevel)"
WT="$(dirname "$ROOT")/zibzo-mask"
PORT=8001
RUN_TESTS=0
OPEN=1

while [ $# -gt 0 ]; do
  case "$1" in
    --test) RUN_TESTS=1 ;;
    --port) PORT="$2"; shift ;;
    --no-open) OPEN=0 ;;
    -h|--help) sed -n '2,10p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
  shift
done

cd "$ROOT"
echo "==> Fetching origin/$BRANCH"
git fetch origin "$BRANCH"

if [ -d "$WT" ] && git -C "$WT" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  if [ -n "$(git -C "$WT" status --porcelain --untracked-files=no)" ]; then
    echo "==> $WT has uncommitted changes: NOT updating it (testing it as is)."
  else
    echo "==> Updating $WT to origin/$BRANCH"
    git -C "$WT" checkout --quiet --detach "origin/$BRANCH"
  fi
else
  git worktree prune
  echo "==> Creating worktree $WT"
  git worktree add --detach "$WT" "origin/$BRANCH"
fi
echo "    $(git -C "$WT" log --oneline -1)"

if [ "$RUN_TESTS" = 1 ]; then
  echo "==> Running tests in $WT/colab"
  cd "$WT/colab"
  [ -d node_modules ] || npm install
  npm test
  npm run test:smoke || echo "!! Smoke tests failed (they need Playwright: npx playwright install chromium)"
  cd "$ROOT"
fi

# Find a free port
while lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; do PORT=$((PORT + 1)); done

URL="http://localhost:$PORT"
echo
echo "==> zibzo ($BRANCH) at  $URL"
echo "    Use localhost, not [::]: Chrome treats [::] as insecure (no tab sync, no offline)."
echo "    Ctrl+C stops the server."
echo
if [ "$OPEN" = 1 ] && command -v open >/dev/null; then (sleep 1; open "$URL") & fi
exec python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "$WT/colab/public"
