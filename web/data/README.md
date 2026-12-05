# web/data

`recorded-rescues.jsonl` (optional): real rescues recorded on the local fork, one `RescueEvent` JSON per line.
Copy it from a rehearsal: `cp rescuer/data/events.jsonl web/data/recorded-rescues.jsonl` (only `mode: "fork"` lines are used).

When the rescuer SSE (`RESCUER_EVENTS_URL`) isn't reachable, e.g. on Vercel, `/api/rescues/stream` replays these
with a "Recorded · fork demo" badge. Without the file it replays the shared fixture with a "Demo data" badge.
Never put invented events in this file.
