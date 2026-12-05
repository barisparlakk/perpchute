#!/usr/bin/env bash
# Assemble a self-contained Hugging Face Space (Docker SDK, free CPU) for the risk API.
#   risk/scripts/hf_bundle.sh [out_dir]        # default: dist/hf-space (gitignored)
# The Space repo gets: Dockerfile, README.md (Space config), requirements.txt, ripcord_risk/,
# fixtures/ (packages/shared/fixtures), data/sample/ (incl. the committed replay results).
# No secrets: the API needs none (Phoenix REST is public; RPC is only used by offline scripts).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
OUT="${1:-$ROOT/dist/hf-space}"
mkdir -p "$OUT"
rm -rf "$OUT/ripcord_risk" "$OUT/fixtures" "$OUT/data"
mkdir -p "$OUT/data"
cp -R "$ROOT/risk/ripcord_risk" "$OUT/ripcord_risk"
cp -R "$ROOT/packages/shared/fixtures" "$OUT/fixtures"
cp -R "$ROOT/risk/data/sample" "$OUT/data/sample"
cp "$ROOT/risk/requirements.txt" "$OUT/requirements.txt"
find "$OUT" -name __pycache__ -type d -prune -exec rm -rf {} +
# Same image as risk/Dockerfile, with paths relative to the Space root.
sed -e 's#COPY risk/requirements.txt#COPY requirements.txt#' \
    -e 's#COPY risk/ripcord_risk#COPY ripcord_risk#' \
    -e 's#COPY packages/shared/fixtures#COPY fixtures#' \
    -e 's#COPY risk/data/sample#COPY data/sample#' \
    -e 's#^\# Build from the repo root.*#\# Built by risk/scripts/hf_bundle.sh from the perpchute repo.#' \
    -e '/^#   docker build -f risk\/Dockerfile/d' \
    "$ROOT/risk/Dockerfile" > "$OUT/Dockerfile"
cat > "$OUT/README.md" <<'MD'
---
title: PerpChute Risk API
emoji: 🪂
colorFrom: blue
colorTo: gray
sdk: docker
app_port: 7860
pinned: false
---

PerpChute risk API (code name `ripcord_risk`): liquidation risk for Phoenix perp accounts, rescue
plans, and the replay lab on 30 days of real Phoenix liquidations.

Routes: `/health`, `/risk/{authority}`, `/plan`, `/markets/at-risk`, `/replay/summary`,
`/replay/events`. Every response has `X-Ripcord-Source` (`live`, `fixture` or `replay-…`).
Source: the `risk/` folder of the PerpChute repository.
MD
echo "HF Space bundle ready: $OUT"
