<div align="center">

<img src="src/assets/logo.svg" alt="" width="96">

# ideal_

**A lightweight desktop IDE for .NET developers who live in Git worktrees, Azure DevOps and SQL Server.**

**[damnedme.github.io/Ideal](https://damnedme.github.io/Ideal/)**

[![Latest release](https://img.shields.io/github/v/release/DamnedMe/Ideal?label=download)](https://github.com/DamnedMe/Ideal/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Status: beta](https://img.shields.io/badge/status-beta-orange)
[![Donate with PayPal](https://img.shields.io/badge/donate-PayPal-8f91f8?logo=paypal)](https://www.paypal.com/pools/c/9v93yMpWYp)

<img src="docs/screenshots/worktree.png" alt="Ideal: worktrees and changes grouped by type, with the diff of the selected file" width="900">

</div>

> **Beta.** Ideal is a side project built around one developer's daily workflow. It works, it is used every day, and it still has rough edges. Bug reports are very welcome.

> 🇮🇹 Documentazione completa in italiano: [docs/README.it.md](docs/README.it.md)

## Why

Visual Studio is slow to start, VS Code needs a dozen extensions to do the same job, and SSMS is a separate app. Ideal puts the parts of a typical .NET team workflow in one window:

- **branch → worktree → pull request** without leaving the editor,
- **C# navigation** (go to definition, implementations, references, live errors) through Roslyn,
- **SQL Server** queries, results and schema next to the code,
- **Azure DevOps** work items, pull requests and develop → qa → prod releases.

It is opinionated: it assumes Git worktrees, a `develop` branch and (optionally) Azure DevOps. If that is not how you work, parts of it will feel odd.

## Screenshots

| | |
|---|---|
| <img src="docs/screenshots/editor.png" alt="Editor with C# file tree and Monaco"> | <img src="docs/screenshots/sql.png" alt="SQL Server query results grid"> |
| **Editor**: Monaco with Roslyn-based C# navigation | **SQL**: object explorer, query tabs, a virtualised grid for 250,000+ rows |
| <img src="docs/screenshots/git.png" alt="Git panel with branches and staged changes"> | <img src="docs/screenshots/settings.png" alt="Settings"> |
| **Git**: branches, stage, commit, push and pull | **Settings**: themes, layout, language (English / Italian), connections |

## Download

Get the installer for your system from the **[latest release](https://github.com/DamnedMe/Ideal/releases/latest)**:

| System | File |
|---|---|
| Windows 10/11 (x64) | `Ideal-Setup-<version>.exe` |
| macOS (Apple Silicon) | `Ideal-<version>-arm64.dmg` |
| Linux | `Ideal-<version>.AppImage`, `ideal_<version>_amd64.deb` or `ideal-<version>.pacman` |

The installed app updates itself (Windows, macOS, AppImage); on Linux packages it offers the update and installs it with your password.

### First launch: the installers are not code-signed yet

Signing certificates cost money, so the builds are unsigned for now. Your system will warn you the first time:

- **Windows**: SmartScreen shows "Windows protected your PC". Click **More info → Run anyway**.
- **macOS**: if it says the app "is damaged" or "can't be opened", move it to Applications and run once in Terminal:
  ```bash
  xattr -dr com.apple.quarantine /Applications/Ideal.app
  ```
- **Linux (AppImage)**: `chmod +x Ideal-*.AppImage` and run it.

The release files are built by GitHub Actions from this repository ([workflow](.github/workflows/release-platforms.yml)), so you can check exactly what went into them, or [build it yourself](#build-from-source).

## Requirements

| Needed for | What |
|---|---|
| everything | **Git** on the `PATH` |
| C# navigation, Build & Run | **.NET SDK 8+** |
| SQL panel | a reachable **SQL Server** (LocalDB, on-prem or Azure SQL) |
| DevOps and Release panels | an **Azure DevOps** organization and a Personal Access Token (scopes: *Code (Read & Write)*, *Work Items (Read)*) |
| data-tier import/export | **SqlPackage** (optional, the app tells you where to get it) |
| phone companion | [Tailscale](https://tailscale.com) on PC and phone (optional) |

Nothing else is required: without Azure DevOps or SQL Server those panels just stay empty.

## First steps

1. **Open a repository**: *open repo* in the title bar (it remembers the last 5).
2. **Tell Ideal where your worktrees live**: *Settings › Git › Worktree* (`.worktrees/` inside the repo, next to it, or any folder). The yellow banner at the top disappears once it is saved.
3. **Optional, Azure DevOps**: *Settings › Azure DevOps › Connections*, add organization, project and PAT. The PAT is checked before saving and stored encrypted.
4. **Optional, SQL Server**: *SQL › New connection*. Windows, SQL and Azure AD authentication are supported, or paste a connection string.
5. Switch the interface language in *Settings › Language* (English or Italian).

## Features

- **Worktrees**: one-click worktree per work item (`feature/<id>`), status ring with uncommitted / to-push / to-pull counts, diff against `develop`, cleanup of merged worktrees, "complete PR" (commit, push, merge develop, open the PR).
- **Changes grouped by type**: Controllers, Services, Repositories, DB migrations, DTOs, UI, tests, config…
- **Editor**: Monaco, C# go-to-definition / implementation / references, hover with XML docs, live compiler diagnostics, Markdown preview, VS or VS Code navigation shortcuts.
- **SQL Server**: SSMS-style connections, object explorer, query tabs and `.sql` files, a grid that stays fast with hundreds of thousands of rows, pinned columns, filters, ER diagram, export to CSV / SQL INSERT / Excel, backup and restore, `.dacpac`/`.bacpac`, one-click Azure SQL firewall rule for your IP.
- **Azure DevOps**: work items, pull requests (approve, reject, complete), release promotion develop → qa → prod for back end and front end.
- **Terminal**: tabs with cmd / PowerShell on Windows and your shell on Linux and macOS, Build & Run for `dotnet` and `node` projects.
- **AI**: a local [MCP server](#security-and-privacy) so Claude Code or other agents can use the IDE, and an optional chat panel with your own Anthropic key or CLI.
- **eco_**: a phone companion app (Android APK or web app) to look at worktrees and diffs, commit, run queries and follow releases from your phone. Source: [DamnedMe/ideal-eco](https://github.com/DamnedMe/ideal-eco).

## Security and privacy

- **No telemetry, no account.** Ideal talks only to the services you configure (your Git remotes, Azure DevOps, SQL Server, the Anthropic API if you use the AI chat), to GitHub to check for updates, and to Google Fonts only if you add a web font in the settings.
- **Secrets stay local.** Azure DevOps PATs and the Anthropic key are encrypted with the OS keychain (DPAPI, Keychain, libsecret) and never reach the UI process.
- **MCP server**: off by default; listens only on `127.0.0.1`, requires a bearer token, is read-only by default, and asks for confirmation in the IDE before destructive actions (discard, remove worktree, data-changing queries, production releases).
- **Remote access (eco_)**: off by default; listens on your Tailscale address, and every new device must be approved on the PC. The optional *LAN* mode is unencrypted: use it only on networks you trust.
- Found a vulnerability? See [SECURITY.md](SECURITY.md).

## Build from source

```bash
git clone https://github.com/DamnedMe/Ideal.git
cd Ideal
npm install

# optional: C# navigation sidecar (needs the .NET SDK)
dotnet build -c Release ide-services/RoslynBridge

npm run dev        # run in development
npm run package    # build an installer for your OS into dist/
```

Requires Node.js 20+. Checks: `npm run typecheck`, the `npm run test:*` scripts, and the Playwright suite (`npm run test:sql-playwright`).

**Stack**: Electron, React, TypeScript, Vite, Zustand, Monaco, xterm.js, simple-git, mssql, and a .NET sidecar with Roslyn (`Microsoft.CodeAnalysis`) for C#.

## Support Ideal

<a href="https://www.paypal.com/pools/c/9v93yMpWYp"><img src="docs/support.png" alt="Support Ideal: donate with PayPal" width="900"></a>

Ideal is free and open source, built in my spare time while I study at university. If it saves you time or you just like it, a small donation helps me pay for my studies and keep improving it.

**[Donate with PayPal](https://www.paypal.com/pools/c/9v93yMpWYp)**

Every contribution, even a coffee, means a lot. Thank you!

## Contributing

Issues and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE) © 2026 Damian Tateo. Icons: [Ionicons](https://github.com/ionic-team/ionicons) (MIT), see [`resources/licenses/`](resources/licenses/).

Ideal was previously called **DamnedIDE**; see the [Italian docs](docs/README.it.md#-da-damnedide-a-ideal) if you are upgrading from it.
