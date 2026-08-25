# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.0] — 2026-08-13

### Added
- `--version` — print the installed version.
- `--path <dir>` — point at a repository without the interactive prompt.
- `--output <file>` — set the onboarding filename (default `ONBOARDING.md`).
- `--ignore <patterns>` — pass comma-separated folders to skip, non-interactively.
- `--yes` / `--non-interactive` — auto-accept stack detection and run headlessly. Combined with `--path`, RepoGuide runs with no prompts at all, suitable for CI and scripts.

### Notes
- Flags override the interactive prompts; running with no flags is unchanged from previous releases. `--yes` without `--path` exits with a clear message instead of hanging.

## [0.1.4] — 2026-08-12

### Added
- `homepage` and `bugs` fields.
- Expanded keywords for discoverability (`llm`, `developer-tools`, `anthropic`, `openai`, `ollama`, `repository`).

### Changed
- Normalized `repository.url` to the `git+https://….git` form.

_Releases before 0.1.4 predate this changelog._
