# How Statzy is built

For whoever is going to change the code, or wants to know what they are about to run: the programs, the way a request and a query take, what is trusted and what is not, and where each part lives. What the platform does is in [features.md](features.md); a table of every folder, in [development.md](development.md#where-things-are).

## The programs

An installation is **one Node process**. It serves the web app and the API, runs the background work and holds the connections to the teams' databases.

```
 Browser                                  Statzy (one Node process)                    Outside
┌──────────────────────────┐            ┌──────────────────────────────┐
│ Web app (React)          │── /api ───▶│ HTTP: src/app.ts, src/http/  │
│   │ messages             │   cookie   │   │                          │
│   ▼                      │            │   ▼                          │
│ Frame, sandboxed:        │            │ The platform's rules: src/   │──▶ its own database
│ draws the dashboard,     │            │   │            │             │    (embedded, or PostgreSQL)
│ no session, no network   │            │   ▼            ▼             │
└──────────────────────────┘            │ SQL checks   Assistant       │──▶ the model's API
 Claude and other AI clients ── /mcp ──▶│   │          src/ai/         │──▶ applications (MCP)
 Scripts, spreadsheets ───── /api/v1 ──▶│   ▼                          │
 Database agent ─────────── /agent/v1 ─▶│ Connectors: src/connectors/  │──▶ the teams' databases
                                        └──────────────────────────────┘
```

Around that process:

- **The platform's own database** holds everything people make: organizations, teams, dashboards with their versions, conversations, the activity log. It is PostgreSQL in both of its forms: embedded in the process (PGlite, a folder in `DATA_DIR`), or a server named in `DATABASE_URL`. `src/db.ts` gives the rest of the code one small interface over the two, so hardly any other file needs to know which it is. Its tables come from `src/migrations/`, applied in order at every start.
- **Imported files** are tables of a DuckDB database per team, in `DATA_DIR/files` (`src/files/`), queried through a connector like any other database.
- **Chromium** draws dashboards on the server: the PDF of a delivery, the picture the assistant looks at (`src/render.ts`). It starts with the first page asked for, and `PDF_BROWSER=off` does without it.
- **Background work** (deliveries, extracts, checks, the hourly clean-up) runs on timers in the same process, started in `src/main.ts`. What must run once is claimed in the database, as a row of `jobs` (`src/jobs.ts`) or by the row of the delivery itself. Beside each timer, `src/main.ts` says what makes it safe with several processes, and `test/two-processes.test.ts` runs two of each on one database.
- **A database agent** is the same program started as `cli agent` in another network. It asks the platform for queries over https and runs them there with the same connectors (`src/agents/`).

On PostgreSQL several processes may share one installation. What they must agree on then lives in the database instead of in memory: kept results, the queries running on each connection, the agents' queries. `defaultSharing` in `src/runtime.ts` makes that choice, in one place.

## A request

1. `src/app.ts` gives it an id, checks the host name it asks for, and limits the size of its body.
2. `src/http/api.ts` refuses a change that does not come from the platform's own pages, reads the session from its cookie, and refuses a window that still shows another team than the active one.
3. A route in `src/http/routes/` says who may call it with a guard (`sessionOf`, `withTeam`, the administration's `managedTeam`…), reads the request and calls a function of `src/`. It holds no SQL and catches no error: the lint refuses the first.
4. That function works for a `Principal` (`src/auth.ts`): one person, in one team, with a role. Two classes do most of it: `Workspace` (`src/workspace.ts`), what a person can do with data, and `Dashboards` (`src/dashboards/service.ts`), what they can do with pages.

Every other way in ends in the same functions with the same `Principal`: an AI client's token on `/mcp` (`src/mcp.ts`), a script's on `/api/v1` (`src/http/v1.ts`), the assistant, a scheduled delivery, which runs as whoever made it. **A rule written in one of those functions holds for all of them; a rule written in a route holds for one.**

## From a dashboard to a database and back

A dashboard is a document (`src/dashboards/validate.ts` says what it may hold): HTML in a small template language, and a list of data sources that name datasets. A dataset is a query with typed parameters, kept in versions. The page never carries SQL.

1. The web app asks for the dashboard's data with the values of its filters. `Dashboards.data` works out which sources the open tab needs, and with which values.
2. For each one, `Workspace.datasetRows` looks for a result already kept, or the same query already running for somebody else. The key has the team, the dataset's version, the parameters and **the credential the query would run with**, so rows an area's own database user reads never reach another area.
3. Otherwise the query is checked (`checkSqlFor`, `src/sql-guard.ts`): one statement, that only reads, of the team's databases. The values of the parameters are bound, never written into the text.
4. `ConnectorPool` opens the connection with the person's area credential, or the team's. Every connector is a small `Driver` inside the same kernel (`src/connectors/kernel.ts`), which counts turns, stops at the time limit and cuts at the limits of rows and bytes. ClickHouse and PostgreSQL are asked first how they read the query, and that is checked too.
5. The rows go back as JSON, and the web app posts them to the frame with the page. The frame fills in the template and mounts the components.

## The assistant

`src/ai/agent.ts` sends the conversation to the model, runs the tools it asks for and repeats until it has an answer. Its tools are the platform's own MCP server (`src/mcp.ts`), called in the same process for the same `Principal`: **the assistant can do nothing the person could not do over MCP**, and a tool added there is there for both. What each kind of conversation may use and spend is in `profiles.ts`.

What it makes is a draft. Publishing takes a person, and so does an action in one of the team's applications (`src/apps/actions.ts`): the server keeps the exact call and runs it when the person confirms it.

The loop, its tools and everything else that asks a model speak the platform's own terms (`src/ai/types.ts`: messages and their blocks, a request, an answer, why a call failed). Each provider has an adapter in `src/ai/providers/` that turns them into its API's and back, and is the only code that knows its SDK: ESLint refuses the import anywhere else. What only Claude has (the cache, trimming a long conversation, a second model for a declined request) is asked for in its adapter.

## What is trusted

| Between | What holds the line |
|---|---|
| One team and another | Every row a team owns carries its team, and every function works for a `Principal`. The database user of each connection is the real limit of what a query reads; the SQL checks are the second one |
| The web app and what a page draws | The frame has an opaque origin: no cookies, no session, no requests, and only scripts named by their hash. It talks to the app by messages, whose types are in `src/shared/frame-protocol.ts` and which the app checks one by one |
| The platform and a component's code | It runs in that frame, never in the app nor in the server. A team's own components are published only once a team lead approves them |
| The platform and a plugin's server code | Nothing: it runs with the server's rights. That is why only the plugins `SERVER_PLUGINS` names are loaded |
| The assistant and what it reads | Rows, pages and applications' answers may hold text written to give it orders. It is told they are data, and what it can do is limited whatever it believes |
| The server and the addresses people set | `src/outbound.ts` checks where a name leads and connects there and nowhere else; never to a cloud's metadata service |
| What is stored and a copy of it | Database passwords and keys are sealed with `SECRET_KEY` (`src/crypto.ts`); people's passwords, sessions and tokens are kept as hashes |

[SECURITY.md](../SECURITY.md) has the detail, and the limits we know of.

## Where the code is

| Folder | What it is | May import |
|---|---|---|
| `src/` | The server and the command line | Its own code; never `web/`, `plugins/` or tests |
| `src/shared/` | What both sides run: the template language, limits, the API's types | Only itself |
| `web/src/` | The web app | `src/shared/` |
| `web/frame/` | The script that draws dashboards inside the frame | `src/shared/` |
| `web/core/` | The core components, built into `plugins/core/` | `src/shared/` |
| `plugins/` | What ships with the platform: components, connectors, formats, themes | Only what the platform hands to a plugin ([plugins.md](plugins.md)) |

The lint holds these lines, so server code never ends in a browser's bundle.

Several parts that other projects take from a library are written here: passkeys, the reader of Excel files, the menus of the web app. [in-house.md](in-house.md) says why, what each one leaves out of its standard, and which tests hold it to it.

The largest and most delicate file is `src/sql-guard.ts`. It reads SQL as text in seven dialects and decides whether it only reads: a change there needs a test of the query it now refuses or lets through, and the suites against real servers ([development.md](development.md#tests)).

## Where to start

- **A new component**: `web/core/components/`, one file each, with its definition in `web/core/manifest/`.
- **Another kind of database**: a plugin with a connector (`plugins/sqlite/` is the shortest).
- **A tool for the assistant**: `src/mcp.ts`, calling a function that already checks who may.
- **A page of the web app**: `web/src/pages/`, listed in `web/src/routes.ts`; its texts, as [development.md](development.md#interface-texts) says.
- **A table or a column**: a new file in `src/migrations/`.
