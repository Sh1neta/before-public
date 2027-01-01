---
name: before-public
description: Three checks before a project goes public - no secrets or private data in files and git history, the README works in a fresh copy, every claim is true. Use before creating a public repository, before making a private one public, before a first release, or when the user asks whether a project is ready to publish.
---

# before-public

Do all three checks in this order. Fix what you find, then repeat the check that failed. Do not publish while a check is open.

## 1. Nothing private

Run this from the project folder:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/before-public.mjs"
```

It reads all files git would publish and the history, with commit and tag messages, but not changes made inside merge commits. It changes nothing. Exit code 0 means nothing found, 1 means there are findings, 2 means it could not run (usually no git project).

- `STOP` lines must go. If a key is in a commit, tell the user to replace the key first. Deleting the line is not enough, because the old commit still has it.
- `LOOK` lines need a decision. Show them to the user and say which ones you think are fine and why, for example an address that is meant to be public.
- Never print a found key, and never rewrite git history without the user's clear yes.

The script knows common kinds of keys, not all of them. Look yourself at config files, sample data and screenshots.

## 2. It works for a stranger

Clone the project into a new empty folder. Follow the README there, word by word: install, run, test. Do not use files, packages or settings that only your working folder has. If a step fails or is missing, fix the project or the README.

## 3. Every claim is true

Read the README as a stranger who does not trust it. For each statement about what the project does, was tested with or needs, name the proof: a test, a command you ran, a line of code. Delete or correct what has no proof. Check that screenshots show the current version.

## Report

Tell the user for each check: passed or not, what you changed, and what you could not check.
