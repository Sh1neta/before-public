# before-public

Claude Code plugin with one skill and one Node script without dependencies.

- `scripts/before-public.mjs`: the scan. Reads only, never prints a found key in full.
- `skills/before-public/SKILL.md`: the three checks that Claude does.
- Test: `npm test`. Check the plugin files: `claude plugin validate .`

## Rules
- Work on a branch and open a pull request. Never push straight to `main`.
- No new dependencies. Every change to the logic gets a test.
- Tests must put fake keys together from parts, so that this project passes its own scan.
- Simple English in texts for users. Claim only what you ran; write down what you did not check.
- Never commit keys, e-mail addresses or paths of your own computer.
