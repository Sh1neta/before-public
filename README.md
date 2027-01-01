# before-public

A Claude Code plugin that does three checks before your project goes public:

1. **Nothing private.** A script looks for keys, secret files, private e-mail addresses and paths with your
   user name, in all files and in the git history, with commit and tag messages.
2. **It works for a stranger.** Claude copies the project to an empty folder and follows the README.
3. **Every claim is true.** Claude looks for a proof for each statement in the README.

## Install

In Claude Code:

```
/plugin marketplace add Sh1neta/before-public
/plugin install before-public@before-public
```

You need Node.js 22 or newer and git. Then ask, for example: *Is this project ready to go public?*

## Real output

A small test project, where a token was deleted in the second commit:

```
before-public: 2 files and 2 commits checked

STOP, never publish these:
  - add.js in commit ffa1fdf: GitHub token (ghp_...9Q)

LOOK, decide for each one:
  - README.md: link to a missing file: docs/shot.png
  - project: no LICENSE, so nobody may reuse the code

A key in an old commit stays public after you delete it from the file. Replace the key first.
```

`STOP` is for things that must go. `LOOK` is for things that may be fine, like an address you want to share.
The script never prints a found key in full, so it does not end up in your chat.

## Without Claude

The script has no dependencies and also runs alone, for example before a push:

```
node scripts/before-public.mjs path/to/project
```

Exit code 0: nothing found. 1: findings. 2: could not check, for example because the folder has no git.

## What it cannot do

- It knows ten common kinds of keys. For other keys use a full scanner like gitleaks as well.
- It does not read pictures, PDF files or other binary files that are in the project now. Look at your screenshots yourself.
- In the history it looks at ordinary commits, not at changes made inside a merge commit.
- It only reports. It never changes files or history.

## Tests

`npm test`. They build small git projects in a temporary folder.

## License

MIT
