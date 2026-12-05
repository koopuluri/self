-- Local, rebuildable index; initialize a fresh index.sqlite in this directory with this schema.
PRAGMA foreign_keys = ON;
BEGIN;
CREATE TABLE IF NOT EXISTS runs (id INTEGER PRIMARY KEY, model TEXT NOT NULL, prompt_hash TEXT NOT NULL, snapshot_hash TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS beats (id INTEGER PRIMARY KEY, position INTEGER NOT NULL, source_hash TEXT NOT NULL, author TEXT NOT NULL, summary TEXT NOT NULL, tags_json TEXT NOT NULL, run_id INTEGER NOT NULL REFERENCES runs);
CREATE TABLE IF NOT EXISTS episodes (id INTEGER PRIMARY KEY, title TEXT NOT NULL, summary TEXT NOT NULL, run_id INTEGER NOT NULL REFERENCES runs);
CREATE TABLE IF NOT EXISTS membership (episode_id INTEGER NOT NULL REFERENCES episodes ON DELETE CASCADE, beat_id INTEGER NOT NULL REFERENCES beats ON DELETE CASCADE, supports_summary INTEGER NOT NULL CHECK(supports_summary IN (0,1)), PRIMARY KEY (episode_id,beat_id));
CREATE INDEX IF NOT EXISTS episodes_by_beat ON membership(beat_id);
COMMIT;
CREATE VIRTUAL TABLE IF NOT EXISTS beat_search USING fts5(text, summary, tags);
CREATE VIRTUAL TABLE IF NOT EXISTS episode_search USING fts5(title, summary);
CREATE TABLE IF NOT EXISTS vectors (key TEXT PRIMARY KEY, vector BLOB NOT NULL);
