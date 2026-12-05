# threads

> π: One local JSON file per task. Its `status` is `open` or `archived`. The `runState` field records whether work is running, waiting, or settled. The file holds the title, summary, and Pi session entries, including messages, tool results, and compaction checkpoints. The same ID survives restarts and archiving.

> π: Threads are the work record; today, model-call and tool-event receipts still live in `π/logs/`. Their absence from a task file does not mean a call was free or that its exact payload was retained. Keep original receipts, not copies in every view.
>
> `summary/cost.json` is a local, on-demand snapshot across all recorded calls, including routing and background calls not attached to a task. Rebuild from the workspace root with `python3 π/agents/manage-threads/work-cost.py`. It separates provider-reported USD, catalog estimates, plan calls without a per-call price, and calls with no usable price. Token totals only cover calls reporting a count. `through` is the latest recorded call end in the snapshot. Subscription fees and settled payments are not inferred from model usage; those belong in `$/`.
