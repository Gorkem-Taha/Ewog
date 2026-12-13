# Contributing to Ewog

Contributions, bug reports, translations, and plugin improvements are welcome.

## Prerequisites

- **Git**
- **Node.js** `>= 22`
- **pnpm** (`corepack enable` or `npm install -g pnpm`)
- **Go** `>= 1.22` (only needed if building the standalone installer in `installer/`)

## Getting Started

```bash
git clone https://github.com/Gorkem-Taha/Ewog.git
cd Ewog
pnpm install
```

## Development & Verification

Before opening a pull request, make sure your changes pass type checking, linting, and build verification:

```bash
pnpm testTsc
pnpm lint
pnpm lint:intl
pnpm lint:patches
pnpm buildStandalone
```

To build the standalone Windows and Linux installers:

```bash
pnpm build:installer
```

## Coding Standards

- Follow the repository engineering and plugin conventions documented in [CLAUDE.md](./CLAUDE.md) (`.rules`).
- Write code, comments, commit messages, and pull request descriptions in English.
- All user-facing UI strings in Ewog settings and plugins should default to English and support Turkish via the built-in bilingual localization system.
- Do not submit selfbots, API abuse, client state spoofing, or plugins that contact untrusted third-party endpoints.
- Keep pull requests focused on a single concern and avoid unrelated refactors.

## Licensing

Ewog is licensed under **GPL-3.0-or-later** ([LICENSE](./LICENSE)). By submitting a contribution, you agree that your contribution will be licensed under the same terms. Please respect upstream attribution documented in [NOTICE](./NOTICE).
