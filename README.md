# Commerce AI Assistant

Platform-agnostic AI shopping assistant for e-commerce catalogs: a NestJS API
with hybrid product search (pgvector + full-text), an LLM agent and an MCP
server. Commerce platforms plug in as catalog adapters; Magento is the first,
with Shopify and WooCommerce planned.

## Contributing with Claude Code

The repo ships Claude Code tooling in `.claude/`: hooks (`.claude/hooks/*.sh`)
and subagents (`.claude/agents/`). It is for contributors only; running the
API does not need it.

Requirements:

- `bash` and `jq` on `PATH`. Hooks need both to work; without `bash` no
  hook runs at all.
- Windows: run Claude Code from Git Bash or WSL; `.sh` hooks do not run in
  plain PowerShell/cmd.
- Hooks run only after you accept the workspace trust dialog for this folder.
  Non-interactive `claude -p` sessions do not count as accepting it, so the
  `test-writer` agent's spec-only guard is not active there.
