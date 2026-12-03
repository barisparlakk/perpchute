#!/usr/bin/env bash
# Spike S1+S2 runner (Linux/WSL). Applies the spike to a pinned rise-public checkout and runs
# the LiteSVM test against the REAL mainnet Phoenix Eternal / Ember / Hawkeye programs
# (fetched read-only from public mainnet RPC by phoenix-rise-litesvm-test, cached for 24h).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
WORK="${SPIKE_WORK:-$HOME/ripcord-spike}"
RISE_COMMIT=84e95e5   # rise-public main on 2026-12-02 (phoenix-rise 0.15.0)

mkdir -p "$WORK"
if [ ! -d "$WORK/rise-public" ]; then
  git clone -q https://github.com/Ellipsis-Labs/rise-public.git "$WORK/rise-public"
fi
cd "$WORK/rise-public"
git fetch -q origin || true
git checkout -q "$RISE_COMMIT" 2>/dev/null || git checkout -q FETCH_HEAD
git checkout -q -- programs/example-program/src/lib.rs programs/example-program/Cargo.toml
git rev-parse --short HEAD

EP=programs/example-program
cp "$HERE/rescue_spike.rs" "$EP/src/rescue_spike.rs"
cp "$HERE/rescue_spike_test.rs" "$EP/tests/rescue_spike.rs"

# Register module, export params, add discriminator + dispatch arm.
perl -0pi -e 's/mod place_stop_loss;/mod place_stop_loss;\nmod rescue_spike;\npub use rescue_spike::RescueSpikeParams;/' "$EP/src/lib.rs"
perl -0pi -e 's/(enum ExampleInstruction \{)/$1\n    RescueSpike,/' "$EP/src/lib.rs"
perl -0pi -e 's/(        if tag == compute_discriminant\("global:show_orderbook_bbo"\) \{)/        if tag == compute_discriminant("global:rescue_spike") {\n            return Some(Self::RescueSpike);\n        }\n$1/' "$EP/src/lib.rs"
perl -0pi -e 's/(    match instruction \{)/$1\n        ExampleInstruction::RescueSpike => {\n            let params = parse_params::<RescueSpikeParams>(data, "rescue-spike: invalid params")?;\n            rescue_spike::process(accounts, &params)\n        }/' "$EP/src/lib.rs"

cd "$EP"
grep -q "^solana-account" Cargo.toml || sed -i '/^\[dev-dependencies\]/a solana-account = "4"' Cargo.toml
export CARGO_TARGET_DIR="$WORK/target-example"
cargo build-sbf -- --locked 2>&1 | tail -5 || cargo build-sbf 2>&1 | tail -5
export RISE_EXAMPLE_PROGRAM_SO="$CARGO_TARGET_DIR/deploy/rise_example_program.so"
export PHOENIX_MAINNET_BPF_PROGRAMS=1
export PHOENIX_MAINNET_BPF_PROGRAM_CACHE_DIR="$WORK/mainnet-bpf-cache"
cargo test --test rescue_spike -- --nocapture --test-threads=1 2>&1 | tee "$WORK/s1s2-test.log" | grep -E "rescue-spike|positions|position before|compute|rejected|result|test result|panicked|error" || true
