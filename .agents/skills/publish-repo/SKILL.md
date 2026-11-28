---
name: publish-repo
description: Back up new shared assets to private R2 and push reviewed self source to GitHub, without deploying the website.
---

From the vault root, follow AGENTS.md. Review the outgoing diff, untracked files, asset manifest and outgoing commits; retain raw thread, session, credential and media exclusions. Verify both vercel.json files disable Git deployments. Use `python3 tools/publishing/publish.py prepare --message 'short lowercase subject'`, review its exact tree, then `tools/publishing/.venv/bin/python tools/publishing/publish.py publish --approved-plan PLAN_ID`. Ensure `gh` is on PATH. On changes, prepare and review again. Report the upload count, commit ID, exact subject and verified push. Do not call Vercel, enable public R2 access or deploy a gateway.
