---
name: deploy-site
description: Deploy the current published self main commit to the existing production website, without pushing Git or uploading archive media.
---

From the vault root, run `python3 tools/publishing/deploy_site.py`. Use the existing signed-in Vercel CLI and project; never substitute a new project or deploy local edits. On an uncertain deploy result inspect the existing deployment before retrying. Verify the production domain, homepage and a representative document. Report commit and deployment URL. Do not run publish repo, change DNS, enable automatic Git deployments, or enable the media gateway.
