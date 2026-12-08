#!/usr/bin/env bash
# Stop: type-check and run unit tests before Claude finishes its turn.
# Why: CLAUDE.md asks Claude to verify work; this hook enforces it. On failure
# Claude is told to keep working ("decision": "block") instead of reporting done.
set -uo pipefail

input=$(cat)
# Already continuing because of this hook: don't loop forever.
[[ $(jq -r '.stop_hook_active // false' <<<"$input") == "true" ]] && exit 0

cd "$CLAUDE_PROJECT_DIR/api" || exit 0
# Nothing changed in code: skip the checks (saves ~2s on every chat answer).
[[ -n $(git status --porcelain -- src test) ]] || exit 0

if ! out=$( { npx tsc --noEmit && npx vitest run --reporter=dot; } 2>&1); then
  jq -n --arg o "$(tail -n 40 <<<"$out")" '{
    decision: "block",
    reason: ("tsc or vitest failed. Fix it before finishing:\n" + $o)
  }'
fi
exit 0
