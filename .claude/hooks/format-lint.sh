#!/usr/bin/env bash
# PostToolUse (Write|Edit): format the edited file and lint it.
# Why: CI fails on prettier/oxlint; fixing it right after the edit is cheaper
# than discovering it in CI. Lint errors AND warnings go back to Claude (exit 2):
# stricter than CI on purpose, warnings left today become noise tomorrow.
set -uo pipefail

file=$(jq -r '.tool_input.file_path // empty')
api="$CLAUDE_PROJECT_DIR/api"

# Only files inside api/ — that's where prettier/oxlint are installed.
[[ -n "$file" && "$file" == "$api/"* && -f "$file" ]] || exit 0
cd "$api" || exit 0

npx prettier --write --ignore-unknown --log-level warn "$file" >&2

if [[ "$file" == *.ts ]]; then
  if ! out=$(npx oxlint --type-aware --deny-warnings "$file" 2>&1); then
    echo "oxlint failed for $file:" >&2
    echo "$out" >&2
    exit 2 # stderr is shown to Claude, which should fix the issue
  fi
fi
exit 0
