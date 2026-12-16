#!/usr/bin/env bash
# Regenerates the docs from docs/tools/src and checks them. Add --sql to also run the schema on PostgreSQL (needs Docker).
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p .build
[ -d node_modules ] || npm install --no-audit --no-fund
[ -d .venv ] || { python3 -m venv .venv && .venv/bin/pip -q install -r requirements.txt; }
PY=.venv/bin/python
$PY workflows.py
$PY schema.py
node graphql.mjs
node rest.mjs
$PY wireframes.py
$PY ui.py
$PY milestones.py
$PY check-units.py
node check-example.mjs
node check-docs.mjs
if [ "${1:-}" = "--sql" ]; then bash check-sql.sh; fi
