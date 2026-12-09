#!/usr/bin/env bash
# PreToolUse (Write|Edit), scoped to the test-writer subagent via its frontmatter.
# Why: "edit only *.spec.ts" in the prompt is a request, not a guarantee.
# This hook makes it a guarantee for Write/Edit (Bash sed is a documented gap).
# Fail closed: if the input can't be parsed, block — a guard that silently
# allows on error is worse than none.
set -uo pipefail

deny() {
  echo "test-writer may only edit *.spec.ts inside the project: $1" >&2
  exit 2 # exit 2 = block the tool call, stderr goes back to the agent
}

command -v jq >/dev/null 2>&1 || deny "jq is not installed, cannot verify path"

file=$(jq -r '.tool_input.file_path // empty') || deny "unreadable hook input"
[[ -n "$file" ]] || deny "no file_path in tool input"

# Reject traversal so "<project>/../elsewhere/x.spec.ts" can't escape the repo.
[[ "$file" != *"/../"* ]] || deny "$file"

[[ "$file" == "$CLAUDE_PROJECT_DIR/"*.spec.ts ]] || deny "$file"
exit 0
