---
name: craft-post
description: Turn a specified stream thought into one saved post, ready for review.
---

“Craft post” on a specific idea means create the artifact now. Use the beat tools to recover the referenced writing; distinguish the writer’s finished thought from their search for the words and from assistant suggestions. For discovery (find options, no specific idea), use the discovery rules in `../make-post/SKILL.md` instead.

Read the existing works in `<3/artifacts/` (for directory works read their main document, not software dependencies). Decide: revision of the same work, fresh post, or continuation of a specific predecessor? Similar subject matter alone is not grounds for a quote. Reuse an existing draft rather than duplicating it.

Use the writer’s supplied opening. Otherwise find or craft a sharp first sentence that can stand alone in the site feed. If they already found the words, keep them. Cut repetition, minimize rewording, and do not invent examples or supporting claims. Write for someone who has never seen the stream: define private shorthand on first use (e.g. “my personal artificial intelligence (π)”), not familiar terms like AI. A continuation can rely on its linked predecessor for context, but must say what it adds.

Save new work as `<3/artifacts>/<generated UUID>.md`, with quoted local `date: "YYYY-MM-DD"` in YAML frontmatter, no title field. Keep the same file, date and publication links on revision. The body is only the post. For a continuation append a separate final paragraph `[previous thinking](./<predecessor-id>.md)`; publication footers go after it. Use the actual relative artifact filename. Never put editorial commentary in the file.

Return the full post, then `quote: <verified X permalink>` on a separate paragraph for a continuation with an X target, then the clickable `[view draft](http://localhost:<port>/<id>)` last. Reuse the personal-site dev server; if none is running, start `npm run dev -- --hostname 127.0.0.1 --port 3100` in `<3/artifacts/personal-site` (use a free port if necessary). Verify the artifact URL serves the draft, not just that the port is open. Do not publish, commit, deploy, or solicit X signals.

On an explicit request to publish, use `π/functions/publish-post/SKILL.md`.

When media is part of the post, embed the selected original on its own line after the caption: `![description](../stream/assets/<filename>)`. Verify the preview shows the intended attachment. Do not substitute another screenshot merely because it is more recent.
