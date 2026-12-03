# agent-boards

macOS windows your coding agent (Claude Code etc.) opens to show you its work.

| Command | What it shows | Docs |
| --- | --- | --- |
| `moodboard` | Images, videos and audio side by side, to compare and pick | [docs/moodboard.md](docs/moodboard.md) |
| `textboard` | A text file you edit and comment on, sending instructions back to the agent | [docs/textboard.md](docs/textboard.md) |
| `reportboard` | A Markdown report (measurements, research, estimates), laid out to read, with comments you send back to the agent | [docs/reportboard.md](docs/reportboard.md) |

## Requirements

- macOS (tested on macOS only)
- [bun](https://bun.sh)

## Setup

```sh
bun install -g github:mohhh-ok/agent-boards
npx skills add mohhh-ok/agent-boards
```

This installs all three commands. To update to the latest commit later, run `bun update -g agent-boards`: running the install line again keeps the commit bun recorded the first time. The skills in `skills/<command>/SKILL.md` tell your agent how to use each window; they follow the [Agent Skills](https://github.com/anthropics/skills) format.

## Development

- How the repository is split and what is shared: [docs/design.md](docs/design.md)
- Changing each window: [docs/moodboard-development.md](docs/moodboard-development.md), [docs/textboard-development.md](docs/textboard-development.md), [docs/reportboard-development.md](docs/reportboard-development.md)
- Tests: `bun test`
- Secret scanning: [gitleaks](https://github.com/gitleaks/gitleaks) checks the staged changes before each commit (a [lefthook](https://github.com/evilmartians/lefthook) pre-commit hook, set up by `bun install` in a clone) and the whole history on every push and pull request (`.github/workflows/gitleaks.yml`). Install gitleaks with `brew install gitleaks`; without it the hook stops the commit. A finding you have checked is not a real secret goes into `.gitleaksignore` by its fingerprint.

## License

MIT
