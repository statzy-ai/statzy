# Contributing

Thank you for helping. This page says how to set up the project, what a change needs before it is merged, and under which terms contributions are accepted. Everyone who takes part follows the [code of conduct](CODE_OF_CONDUCT.md).

## Set up

You need Node 22.19 or later (24, the version in `.nvmrc`, is the one the image runs) and pnpm 12 (`npm install -g pnpm@12`), which switches by itself to the exact version `packageManager` in `package.json` names.

```sh
pnpm install
pnpm dev        # the server, with an embedded database in ./data
pnpm dev:web    # the web app with hot reload, in a second terminal
```

New to the code? [docs/architecture.md](docs/architecture.md) says how it fits together and where to start. [docs/development.md](docs/development.md) explains running it from the source code and its tests; [docs/install.md](docs/install.md), the command line and the configuration.

The files in `docs/` are also the pages of [statzy.app/docs](https://statzy.app/docs/). The website lives in [statzy-ai/website](https://github.com/statzy-ai/website), which copies them with `pnpm sync-docs`; a new doc also needs a place in the website's sidebar.

## Before you open a pull request

- `pnpm run check` passes: the types, the lint and the tests (`pnpm run check:fast` leaves out the tests and the slower lint). Tests that need a database server (ClickHouse, PostgreSQL, MySQL…) are skipped without one; CI runs them, and [docs/development.md](docs/development.md#tests) says how to run them here. `pnpm run hooks` makes `git push` run `check:fast` first.
- `pnpm run test:e2e` passes when the change touches the web app or the frame.
- `pnpm run check:plugins` passes when the change touches the core plugin's components (`web/core`), the frame or a plugin of `plugins/` or `gallery/src/`: it checks each as `plugin check` does, drawing the components with the real ECharts in a browser, light, dark and at a phone's width (about half a minute).
- A change to the platform's own database is a new file in `src/migrations/`, named with the next free number and what it creates or changes (`0119-what-it-does.ts`). Released migrations are never edited: the server warns when one was, and refuses two files with the same number.
- A migration that moves or fills in data (a backfill, rows copied to a new table) has a test of the upgrade itself, with rows written as an older version wrote them: open a database stopped before it (`openDb({ dataDir: 'memory', migrations: all.filter((m) => m.version < N) })`), insert those rows, run `migrate(db, all)`, and check what they became (`test/ai-registry.test.ts` does it for 0061).
- New behaviour has tests: server tests in `test/`, web app, frame and plugin tests in `test/web/`.
- Code, comments, interface texts and documentation are in English. You only need to write the English text: one that another language does not have yet is shown in English, `pnpm run texts` lists it, and it is translated before a release. If you speak Spanish, Portuguese or French, add yours too; [docs/development.md](docs/development.md#interface-texts) says where each text goes. The server’s few emails and pages are the exception: they are written in the four languages at once.
- Examples stay neutral: no company, customer or person names, and nothing that only fits one business.
- Comments explain why, in plain words. Keep functions small and follow the naming around them.
- The web app and the frame run in browsers: of the server's code they import only `src/shared`, which imports nothing but itself. The lint refuses any other import across those lines.
- The web app reads the server through `useQuery` (`web/src/lib/query.ts`; what several pages read, and the changes that make it old, in `web/src/queries.ts`), not in an effect of its own. In `web/src` no comment turns the lint off: what an effect reads without waiting for it goes in a `useEffectEvent`.
- A type both the server and the web app use (what an endpoint answers, what a request sends) is written once in `src/shared/api/`, not on each side. A server answer built in place can say so: `c.json({ … } satisfies Me)`.
- New routes of the web API follow one convention, even where older ones differ: creating something answers 201 with what was made; something a person turns on and off (a favourite, a template, sharing) is `PUT` to turn it on and `DELETE` to turn it off, on a path of its own (`/api/dashboards/:name/favorite`); a mistake is a `UserError` with a code. In names, *scheduled questions* are what `/api/investigations` keeps, and *shared analyses* are conversations a member shared with the team: older routes call both "investigations".

- A change people will notice adds a file to [changes/](changes/README.md) saying what changes for them; `CHANGELOG.md` is written from those files when a version is released (`pnpm run release <version>`).

Describe in the pull request what changes for the people who use the platform, and how you checked it. CI runs all of the above on it, and the pull request is merged once it passes.

## Security

Do not open a public issue for a security problem. Report it privately as [SECURITY.md](SECURITY.md) says, with the steps to reproduce it.

## License of contributions

The project is licensed under the [GNU Affero General Public License v3.0 or later](LICENSE), and what you send is distributed under the same license. You keep your rights over it, and there is no agreement to sign.

What is asked is that each commit of a pull request is **signed off**: its message ends with a line that `git commit -s` writes for you.

```
Signed-off-by: Your Name <you@example.com>
```

With it you certify the [Developer Certificate of Origin](DCO). In short: you wrote the change, or you have the right to send it, and you know that it and your line stay public. Use a name you are known by and the address the commit has; the one GitHub gives you to keep yours private will do. CI checks it. For commits you already made: `git rebase --signoff origin/master`, then `git push --force-with-lease`.

The maintainers may offer the platform under other terms in the future (for example a commercial license or a hosted service). Before that, contributors would be asked for their agreement; contributions already accepted stay available under the AGPL.
