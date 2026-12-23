# Run Ownvero Sign on your computer

Start in a trusted checkout on a private Mac or Linux computer. Use a regular user account, Node.js 22.22 or newer with npm, and the PostgreSQL 17 server tools. The launcher needs both `postgres` and `initdb`. You can leave an existing database server running. Allow about 1 GB of free space and access to the npm registry for the first install.

## Start

From the repository folder, run this in a private terminal.

```sh
npm run local
```

On a Mac you can also open **Start Ownvero Sign.command** in the extracted folder. The script is unsigned. If macOS blocks it, use a trusted source checkout and follow your organisation’s software policy. The launcher tries your active Node, local nvm installations, Homebrew and standard locations for a compatible runtime. This selection applies only to Ownvero Sign. The direct command with a compatible Node already active is `node scripts/start-local.mjs`. These entry points install locked dependencies, compile the app, create a dedicated database and check the app and database before showing the browser address. The first launch takes longer. Later launches reuse the local build while the source remains unchanged.

1. Open [http://127.0.0.1:4317](http://127.0.0.1:4317) using the exact address printed by the launcher.
2. On first run, copy the private setup code from the terminal into the owner form. Choose a workspace name and create your account. Keep your password in a password manager.
3. Leave the terminal open while using Ownvero Sign. Press **Ctrl+C** to close the app and database. Wait for the shutdown message before closing the terminal.
4. Run the same command next time and sign in. Your workspace, documents and account remain on this computer.

The setup code changes whenever you restart before creating an owner. After the first workspace is created the launcher stops displaying it. The code appears only when input and output are terminals. If you redirected output, stop the process and start it again in a private interactive terminal. Avoid terminal recording and screen sharing during setup.

## What stays local

The application and PostgreSQL bind to `127.0.0.1` only. PostgreSQL uses [SCRAM password authentication](https://www.postgresql.org/docs/17/auth-password.html), with separate administration and application roles. The application role owns only its dedicated database and has no superuser, role creation or database creation privileges. The launcher never points the application at an existing server using a supplied connection string.

The ignored `.ownvero-sign-local/` directory holds the private database, generated installation keys and build caches. Its permissions are restricted to your OS account. The launcher checks ownership and permissions before reuse. It leaves the checkout’s `.env`, `dist` and `node_modules` alone. Existing application and integration environment variables are excluded. Email, webhooks, remote intelligence and other external integrations stay off. For a deployment with configurable integrations, use the [operations guide](OPERATIONS.md).

Treat the entire directory as sensitive. Keep it out of shared or cloud-synced folders. Use disk encryption and synthetic documents for evaluation. Never upload the directory, its database or `installation.json` to a support ticket. Losing that file can make stored data unusable. Before changing versions, stop cleanly and take a protected backup of the entire directory. For local recovery, restore the matching checkout, data and keys together on a compatible machine using PostgreSQL 17. Preserve file ownership and private permissions.

## Troubleshooting

- **Missing PostgreSQL tools** — The launcher checks `/Library/PostgreSQL/17/bin`, standard Homebrew locations, `/usr/lib/postgresql/17/bin` and PATH. Add the PostgreSQL 17 bin directory to PATH if installed elsewhere. A standalone `psql` client is insufficient.
- **Port in use** — Check for an existing launcher first. The default ports are 4317 for the app and 56484 for PostgreSQL. Choose two available ports if needed, for example `npm run local -- --port 4382 --database-port 56624`. Keep using those flags on subsequent launches so saved links use the same address.
- **Installation or build failed** — Check Node and npm versions, network access and free space. Re-run the command. The launcher keeps previous build caches when the package lock, platform or Node version changes. After a clean stop you can reclaim space by removing only the generated `dependencies-*` and `install-*` directories inside `.ownvero-sign-local/`.
- **Private files missing or permissions unsafe** — Stop and restore your protected backup. Do not generate replacement keys for an existing database. The expected permissions are 0700 for the installation directory and 0600 for the private configuration file.
- **Unclean shutdown** — Check for running local processes before trying again. Never remove PostgreSQL lock files manually. Use the normal stop procedure whenever possible.

## Verification

Run `node --import tsx --test tests/local-start.test.ts` from a development checkout with dependencies installed. The suite covers key reuse, permissions, unsafe paths, port validation and terminal-only setup prompts. Local macOS testing used Node 22.22.2 and 22.23.4 and PostgreSQL 17.3 with synthetic data. That run used the older build. The RC launcher was exercised on Linux AMD64. Windows and current macOS builds still need target testing. Linux import and image workers require [bubblewrap and util-linux](UPLOADS.md). Use [Docker Compose](OPERATIONS.md) for platforms without the required local tools.
