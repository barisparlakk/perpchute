"""PerpChute risk API on a Hugging Face Space (Gradio SDK, CPU basic). Copied to the Space root as
app.py by risk/scripts/hf_bundle.sh; HF runs `python app.py`.

Serves the unchanged FastAPI app (`ripcord_risk.api`), so every route keeps its path (/health,
/risk/..., /plan, /markets/at-risk, /replay/*), and mounts a small Gradio overview page at /ui.
Paths are relative to the Space root (no Dockerfile ENV here).
"""

from __future__ import annotations

import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent
os.environ.setdefault("RIPCORD_FIXTURES_DIR", str(ROOT / "fixtures"))
os.environ.setdefault("RIPCORD_REPLAY_DIR", str(ROOT / "data" / "sample" / "replay"))

try:  # ZeroGPU startup check only; the API runs on CPU.
    import spaces
except ImportError:  # local runs without the `spaces` package (preinstalled on ZeroGPU Spaces)
    spaces = None

import gradio as gr
import uvicorn
from fastapi.responses import RedirectResponse

from ripcord_risk import replay_store
from ripcord_risk.api import app

if spaces is not None:

    @spaces.GPU
    def _zerogpu_marker() -> None:
        """ZeroGPU startup check only; the API runs on CPU. Never called."""


def replay_table(preset: str) -> str:
    try:
        s = replay_store.summary(preset)
        x = replay_store.load(preset)["extra"]
    except replay_store.ReplayMissing as e:
        return f"No replay results: {e}"
    rows = [
        ("Liquidation episodes", f"{s.liquidations_in_window:,}"),
        ("Prevented (no liquidation within 4h)",
         f"{s.prevented_pct:.1f}% ({s.liquidations_prevented:,})"),
        ("Too late (trigger in the liquidation candle)", f"{x['tooLate']:,}"),
        ("Median position kept, prevented", f"{x['medianKeptFractionPrevented']:.0%}"),
        ("Data", f"{s.data_source}, real Phoenix liquidations 2026-11-03 → 12-03"),
    ]
    return "| | |\n|---|---|\n" + "\n".join(f"| {a} | {b} |" for a, b in rows)


with gr.Blocks(title="PerpChute Risk API") as demo:
    gr.Markdown(
        "# PerpChute risk API\n"
        "Liquidation risk for Phoenix perp accounts, rescue plans, and the replay lab on 30 days "
        "of real Phoenix liquidations, replayed with the Guard's step limits (10 bps slippage "
        "assumed).\n\n"
        "JSON routes: [`/health`](/health) · [`/replay/summary`](/replay/summary?preset=conservative)"
        " · [`/replay/events`](/replay/events?preset=conservative&limit=5) · "
        "[`/markets/at-risk`](/markets/at-risk) · `/risk/{authority}` · `POST /plan` · "
        "[OpenAPI docs](/docs)"
    )
    preset = gr.Radio(["conservative", "balanced", "aggressive"], value="conservative",
                      label="Policy preset")
    table = gr.Markdown(replay_table("conservative"))
    preset.change(replay_table, preset, table)


@app.get("/", include_in_schema=False)
def _root() -> RedirectResponse:
    return RedirectResponse("/ui")


app = gr.mount_gradio_app(app, demo, path="/ui")

if __name__ == "__main__":
    # Bind where the Gradio SDK expects the app (HF sets these); never PORT, which HF uses for
    # something else on the same machine. Only this one server binds: no demo.launch().
    uvicorn.run(app, host=os.environ.get("GRADIO_SERVER_NAME", "0.0.0.0"),
                port=int(os.environ.get("GRADIO_SERVER_PORT", "7860")))
