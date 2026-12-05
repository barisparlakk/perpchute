#!/usr/bin/env bash
# Assemble a Hugging Face Space (Gradio SDK, CPU basic = free) for the PerpChute risk API.
#   risk/scripts/hf_bundle.sh [out_dir]        # default: dist/hf-space (gitignored)
# HF marks the Docker SDK as paid, so the Space runs `python app.py` (Gradio SDK): app.py serves
# the unchanged FastAPI app (every route at its usual path) plus a small Gradio page at /ui.
# The Space repo gets: app.py, README.md (Space config), requirements.txt, ripcord_risk/,
# fixtures/ (packages/shared/fixtures), data/sample/ (incl. the committed replay results).
# No secrets: the API needs none (Phoenix REST is public; RPC is only used by offline scripts).
# risk/Dockerfile stays in the repo for local/container use; it is not part of the Space.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
OUT="${1:-$ROOT/dist/hf-space}"
GRADIO_VERSION="${GRADIO_VERSION:-5.50.0}"
mkdir -p "$OUT"
rm -rf "$OUT/ripcord_risk" "$OUT/fixtures" "$OUT/data" "$OUT/Dockerfile"
mkdir -p "$OUT/data"
cp -R "$ROOT/risk/ripcord_risk" "$OUT/ripcord_risk"
cp -R "$ROOT/packages/shared/fixtures" "$OUT/fixtures"
cp -R "$ROOT/risk/data/sample" "$OUT/data/sample"
cp "$ROOT/risk/scripts/hf_app.py" "$OUT/app.py"
find "$OUT" -name __pycache__ -type d -prune -exec rm -rf {} +
# Direct deps only, unpinned above our minimums: the Gradio SDK installs gradio itself and pins
# fastapi/starlette, so the locked risk/requirements.txt would clash with it.
cat > "$OUT/requirements.txt" <<'REQ'
fastapi>=0.115
uvicorn[standard]>=0.30
pydantic>=2.8
httpx>=0.27
numpy>=1.26
pandas>=2.2
scipy>=1.13
REQ
cat > "$OUT/README.md" <<MD
---
title: PerpChute Risk API
emoji: 🪂
colorFrom: blue
colorTo: gray
sdk: gradio
sdk_version: ${GRADIO_VERSION}
python_version: "3.11"
app_file: app.py
pinned: false
---

PerpChute risk API (code name \`ripcord_risk\`): liquidation risk for Phoenix perp accounts, rescue
plans, and the replay lab on 30 days of real Phoenix liquidations.

Routes: \`/health\`, \`/risk/{authority}\`, \`/plan\`, \`/markets/at-risk\`, \`/replay/summary\`,
\`/replay/events\`; a small overview page at \`/ui\`. Every API response has \`X-Ripcord-Source\`
(\`live\`, \`fixture\` or \`replay-…\`). Source: the \`risk/\` folder of the PerpChute repository.
MD
echo "HF Space bundle (Gradio ${GRADIO_VERSION}) ready: $OUT"
