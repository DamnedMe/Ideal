# Contributing to Ideal

Thanks for taking the time! Ideal is a small project, so the process is light.

## Reporting a bug

Open an [issue](https://github.com/DamnedMe/Ideal/issues/new/choose) with:

- your OS and the Ideal version (*Settings › General › Updates*),
- what you did, what you expected and what happened,
- a screenshot if it is a UI problem,
- for update problems, the tail of `logs/updater.log` in the app data folder.

Please remove connection strings, server names, tokens and anything else private before posting.

## Proposing a change

1. Open an issue first for anything bigger than a small fix, so we can agree on the approach.
2. Fork the repository and branch off **`develop`** (`main` only receives releases).
3. Keep the change focused; match the style of the surrounding code.
4. Run the checks:
   ```bash
   npm run typecheck
   npm run build
   npm run test:<area>          # the node scripts in package.json for the part you touched
   npm run test:sql-playwright  # if you changed the SQL panel
   ```
5. Open a pull request **against `develop`** and describe what changed and how you tested it.

Interface texts are written in English in the code and translated in `src/locales/it/`; `npm run test:i18n` lists missing translations.

## Development setup

```bash
npm install
dotnet build -c Release ide-services/RoslynBridge   # optional, C# navigation
npm run dev
```

Node.js 20+ is required; the .NET SDK 8+ only for the C# sidecar.

## License

By contributing you agree that your contribution is released under the [MIT License](LICENSE).
