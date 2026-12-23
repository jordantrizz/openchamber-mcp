---
title: Releasing
description: Bump the version, land a release commit on main, tag it and let GitHub Pages publish the docs.
---

## Before you release

1. Make sure `CHANGELOG.md` has the changes under `## [Unreleased]` and move
   them under a `## [X.Y.Z] - YYYY-MM-DD` heading.
2. Bump `version` in `package.json` to the same `X.Y.Z`.
3. Run the checks:

   ```bash
   npm test
   npm run build:check
   cd website && npm ci && npm run typecheck && npm run build && cd ..
   bash scripts/check-docs-site.sh --site website --repo-root . --docs docs
   ```

4. If `src/` changed, commit the rebuilt `dist/` with it.

## Land the release

Work on a task branch and merge it into `main` as one `Release X.Y.Z` commit
whose body lists the step subjects. Tag the release commit with an annotated
`vX.Y.Z` tag:

```bash
git switch main
git pull --ff-only
git merge --no-ff <task-branch>
git tag -a vX.Y.Z -m "Release X.Y.Z"
```

Pushing `main` and the tag requires maintainer approval; never force-push
`main`. Delete the merged task branch with `git branch -d`.

## Docs deployment

The `.github/workflows/docs.yml` workflow deploys the Docusaurus site to
GitHub Pages on every push to `main` that changes `website/`, `docs/`,
`README.md` or the workflow itself. It runs `npm ci`, `npm run typecheck`,
`npm run build`, `scripts/check-docs-site.sh` and only then uploads and
deploys the Pages artifact.

One-time setup: in the repository settings set **Pages → Source** to
**GitHub Actions**. Until then the deploy job fails with "Get Pages site
failed". The site URL is https://jordantrizz.github.io/openchamber-mcp/.

After a deploy, check the live URL and one deep page, and confirm the search
box returns a result URL starting with `/openchamber-mcp/`; a stale result is
fixed with `npm run clear && npm run build` in `website/`.
