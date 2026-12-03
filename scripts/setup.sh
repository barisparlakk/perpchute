#!/usr/bin/env bash
# One-time setup per clone. Safe to re-run.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -d .git ] || git init -b main
git config core.hooksPath .githooks
chmod +x .githooks/* scripts/*.sh 2>/dev/null || true
[ -f .env ] || cp .env.example .env
mkdir -p .keys
# Claude Code project settings: hide commit/PR attribution, block reading secrets
if [ ! -f .claude/settings.json ]; then
  mkdir -p .claude
  cat > .claude/settings.json <<'JSON'
{
  "$schema": "https://json.schemastore.org/claude-code-settings.json",
  "attribution": { "commit": "", "pr": "" },
  "permissions": {
    "deny": ["Read(./.env)", "Read(./.env.*)", "Read(./.keys/**)"]
  }
}
JSON
fi
echo "✓ hooks: $(git config core.hooksPath)  ✓ .env  ✓ .keys/  ✓ .claude/settings.json"
echo "Next: read README.md → 'Start the agents'."
