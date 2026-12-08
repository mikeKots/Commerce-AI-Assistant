#!/usr/bin/env bash
# PreToolUse (Bash): block force-push and commits/pushes to main.
# Why: main is protected on GitHub too; this catches the mistake locally, before
# the command runs. Regex on a command string is best effort, not a security
# boundary: the GitHub ruleset is the real guard.
set -uo pipefail

cmd=$(jq -r '.tool_input.command // empty')
[[ "$cmd" == *git* ]] || exit 0

deny() {
  jq -n --arg r "$1" '{
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: $r
    }
  }'
  exit 0
}

if [[ "$cmd" =~ git[[:space:]]+push.*(--force|[[:space:]]-f([[:space:]]|$)) ]]; then
  deny "Force-push is not allowed. Use a new commit instead of rewriting history."
fi

if [[ "$cmd" =~ git[[:space:]]+push.*[[:space:]](main|HEAD:main)([[:space:]]|$) ]]; then
  deny "Pushing to main is not allowed: open a PR from a feature branch."
fi

branch=$(git -C "$CLAUDE_PROJECT_DIR" branch --show-current 2>/dev/null)
if [[ "$branch" == "main" && "$cmd" =~ git[[:space:]]+(commit|push) ]]; then
  deny "Current branch is main. Create a branch first: git switch -c <type>/<name>."
fi
exit 0
