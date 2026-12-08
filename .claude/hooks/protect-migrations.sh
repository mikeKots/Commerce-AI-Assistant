#!/usr/bin/env bash
# PreToolUse (Write|Edit): block edits to committed migrations in api/drizzle/.
# Why: a committed migration may already have run on other databases; editing it
# causes schema drift. Fix with a new migration (`npm run db:generate`).
# Untracked migrations (just generated, not committed yet) may still be edited.
set -uo pipefail

file=$(jq -r '.tool_input.file_path // empty')
[[ "$file" == "$CLAUDE_PROJECT_DIR/api/drizzle/"* ]] || exit 0

if git -C "$CLAUDE_PROJECT_DIR" ls-files --error-unmatch "$file" >/dev/null 2>&1; then
  jq -n --arg f "$file" '{
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: ("\($f) is a committed migration. Never edit applied migrations: change the Drizzle schema and run `npm run db:generate -- --name <name>` to create a new one.")
    }
  }'
fi
exit 0
