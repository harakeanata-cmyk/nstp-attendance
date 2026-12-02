# Repository workflow

- Before changing the app, fetch `origin/main` and incorporate collaborators' latest commits. Preserve local changes and the `data/` directory.
- For each completed change requested by the user, run the relevant checks, commit the intended project files, and push the commit to `origin/main`.
- Keep `data/`, `node_modules/`, credentials, and temporary files out of commits.
- If a push cannot complete, report the reason and the local commit so the change is not mistaken for a published update.
