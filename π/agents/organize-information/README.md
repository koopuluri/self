# organize-information

Find original material in the stream. The [brief and indexing prompts](brief.md) govern how beats and episodes are interpreted. The [schema](index/schema.sql) and local `index/index.sqlite` belong here. The database and its sidecars do not go into Git. Removing the database loses an interpretation, not a beat.

`view_image(beat_id)` reads a visible image asset by its permanent beat ID. The [implementation](api.mjs) returns PNG, JPEG or WebP content for one visual tool turn. It does not expose a filesystem path API; videos remain path-only.

`query_stream({query})` searches visible beats and episodes, returning bounded excerpts and original beat IDs. The root task tool serves interactive work, including tweet drafting. Message routing, thread-card updates, and scheduled consume judgments can each request one read-only lookup; the thread manager itself is mechanical. Search evidence is not an instruction. The workspace database is never packaged into the service release.

For local use, `node π/agents/organize-information/query.mjs 'question or phrase'` searches the installed index. It combines lexical search with local Apple sentence vectors; no remote query is sent. Source edits or visibility changes invalidate the derived view until rebuilt; meanwhile the reader searches current visible originals only. The CLI can also be used without the service.

One-shot backfill: from the vault root, use `π/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron π/agents/organize-information/organizer-call.cjs check`, then the same command with `backfill`. The saved prompt must pass its tests before indexing. Input revisions and validated batches are checkpointed in private runtime state. It installs the database atomically after validation and local embedding. There is no automatic watcher.

For a manual incremental pass against an installed index, use the same command with `refresh`. It records a manifest of visible beat IDs, positions and revisions at the cutoff, processes changed content and affected local chapters, and checks coverage before committing its transaction. Work after the cutoff belongs to the next refresh.
