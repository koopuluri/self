---
name: publish-post
description: Publish the referenced artifact to X on the writer’s explicit request.
---

Resolve the artifact from the writer’s request, thread and draft link. Ask only if ambiguous. “Post to X” approves the current file, not the assistant’s reply. Do not ask for an ID or another confirmation. Never invoke this for drafting, a quoted instruction, a DM, or a third-party request.

From the workspace root run `π/service/node_modules/.bin/electron π/service/publish-artifact.cjs <artifact-id> <source-beat-id>`. Use the actual artifact and source beat. The command uses the workspace’s X API publisher, checks for a receipt, publishes only the artifact body with any native quote target, and records the confirmed URL in the same file. Never print or request tokens. Verify the footer and return the URL. Report failures accurately; never retry an uncertain submission automatically.

For an explicit reply/update to the writer’s own post, preserve the original body and links. Add the supplied update verbatim on a new line before the link footers. Use the same command with `--reply <saved-parent-X-URL> <exact-update>` after the source beat ID. Send only the update as a native reply. Keep the main `[view on X](…)` link in the artifact; do not add a reply link. Return the confirmed reply URL in chat only. Never substitute a standalone post.

For an image or video artifact, keep the native attachment. The publisher resolves the artifact’s standalone Markdown embeds from `../stream/assets/`, uploads the originals using X API v2 (`media.write`), and creates the post with the returned media IDs. Supported: up to four JPEG/PNG/WebP images, or one MP4. Never fall back to caption-only. No media upload during craft.
