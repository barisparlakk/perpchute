"""(Re)build and execute notebooks/replay.ipynb:  uv run --group analysis python notebooks/build_replay_notebook.py"""
from pathlib import Path

import nbformat as nbf
from nbclient import NotebookClient

HERE = Path(__file__).resolve().parent
md, code = nbf.v4.new_markdown_cell, nbf.v4.new_code_cell
nb = nbf.v4.new_notebook()
nb.cells = [
    md("# PerpChute replay lab: pitch figures\n\n"
       "Real Phoenix liquidations, **2026-11-03 → 12-03** (SOL, BTC, ETH): **2,771 episodes**, "
       "replayed with the PerpChute Guard's step limits (D-011). Assumptions: 10 bps slippage "
       "(no historical order book), isolated-position reconstruction from the first liquidation "
       "fill, 1-minute mark candles.\n\n"
       "Reproduce: `uv run python -m ripcord_risk.replay --preset <p>` → `ripcord_risk.replay_export` "
       "→ this notebook. **$ saved is not shown**: it is noise around zero, driven by a few large "
       "positions (D-011)."),
    code("import json, sys\nfrom pathlib import Path\nsys.path.insert(0, str(Path.cwd()))\n"
         "import replay_figures as rf\nfrom IPython.display import Image, display\n"
         "paths = rf.build_all()\n"
         "rows = []\nfor p, trig in rf.PRESETS:\n    d = rf.load(p)\n    s, x = d['summary'], d['extra']\n"
         "    rows.append((p, trig, s['preventedPct'], round(100 * rf.held_12h(d), 1), x['tooLate'], "
         "x['medianKeptFractionPrevented']))\n"
         "print(f\"{'preset':<13}{'trigger':>8}{'prevented 4h %':>16}{'open after 12h %':>18}{'too late':>10}{'median kept':>13}\")\n"
         "for r in rows:\n    print(f'{r[0]:<13}{r[1]:>8}{r[2]:>16}{r[3]:>18}{r[4]:>10}{r[5]:>13}')"),
    md("## 1. Outcome of every liquidation episode\nHatched rows are the D-009 trigger "
       "**proposal** (not adopted); the top three are the presets as defined today."),
    code("display(Image(filename=str(paths[0])))"),
    md("## 2. Position kept by prevented episodes\nThe Guard trims, it does not close: at most "
       "75% (in bps of the current position) per 24h. Gray: 'prevented' within 4h but liquidated "
       "4–12h later, once the 24h cap was used up."),
    code("display(Image(filename=str(paths[1])))"),
    md("## 3. Warning time\nShare of episodes where the score trigger fired at least *x* before "
       "the real liquidation. A trigger in the same 1-minute candle as the liquidation is counted "
       "as too late."),
    code("display(Image(filename=str(paths[2])))"),
]
nb.metadata["kernelspec"] = {"name": "python3", "display_name": "Python 3", "language": "python"}
NotebookClient(nb, timeout=300, resources={"metadata": {"path": str(HERE)}}).execute()
nbf.write(nb, HERE / "replay.ipynb")
print("wrote", HERE / "replay.ipynb")
