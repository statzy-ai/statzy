# Install and run Statzy

With Docker (below) the platform runs with its own PostgreSQL. To run it from the source code instead, see [development.md](development.md).

## Install with Docker

Docker with Compose. From the `deploy` folder:

```bash
cp .env.example .env
# Fill in SECRET_KEY (openssl rand -base64 32), POSTGRES_PASSWORD (openssl rand -hex 24), ADMIN_EMAIL and PUBLIC_URL.
docker compose up -d
docker compose logs app
```

A one-time link to choose the admin's password (valid 24 hours; restart the app for a new one) is mailed to them when `SMTP_URL` is set, and shown in the log otherwise. Sign in: a welcome page creates the organization and its first team, and **Getting started** connects the data (or loads sample data) and adds the assistant's key. Invite people from **Settings**.

`docker compose up` downloads the published image of the version (`ghcr.io/statzy-ai/statzy`, for amd64 and arm64), and builds it from the source when there is none to download. To run changes of your own, `docker compose build` first. `STATZY_VERSION` in `.env` runs another version than the one `compose.yaml` names.

The source is not needed to run it: from version 0.4.0, each [release](https://github.com/statzy-ai/statzy/releases) carries the two files. In an empty folder:

```bash
curl -fLO https://github.com/statzy-ai/statzy/releases/latest/download/compose.yaml
curl -fL -o .env https://github.com/statzy-ai/statzy/releases/latest/download/env.example
# Fill in .env as above, then:
docker compose up -d
```

Imported files are kept in the `app-data` volume (`/app/data/files`, one DuckDB file per team).

- Keep a copy of `SECRET_KEY`: without it, saved connection passwords cannot be read.
- To replace `SECRET_KEY` (it leaked, or by policy): put the new key in `SECRET_KEY` and the old one in `SECRET_KEY_PREVIOUS`, restart, and run `pnpm run cli secret-key reseal` (with Docker, the old key goes in `deploy/.env` too, then `docker compose up -d` and `docker compose exec app node dist/cli.js secret-key reseal`). It seals every kept secret again with the new key and says when `SECRET_KEY_PREVIOUS` can go. Until then the old key still opens what it sealed. Recovery codes of two-step sign-in made before work only while the old key is set: people can make new ones in **Security**.
- By default the port is only published on this machine. To open it, set `BIND_ADDRESS=0.0.0.0` and `PUBLIC_URL` to the address people use, ideally https behind a reverse proxy, and then set `TRUST_PROXY=1`.
- The command line runs inside the container: `docker compose exec app node dist/cli.js show`.
- The database lives in the `db-data` volume, the imported files and the plugins from the gallery in `app-data`. Back them up together with `docker compose exec -T app node dist/cli.js backup --out /app/data/backups/<date>` (see [Backups](#backups)), then copy that folder off the machine: the image has `pg_dump` and `pg_restore` for PostgreSQL 17, the version `compose.yaml` runs. For a newer server build it with `--build-arg PG_CLIENT=18`.
- The image includes Chromium, which prints dashboards as PDF (downloads and scheduled deliveries) and draws them for the assistant to look at. To build it without (a smaller image), `docker build --build-arg PDF=false`.

### One container, to try it

Without a PostgreSQL server the image keeps its database in its data folder, which is enough to try it or for a small team:

```bash
docker run -d --name statzy -p 127.0.0.1:4000:4000 -v statzy-data:/app/data \
  -e SECRET_KEY="$(openssl rand -base64 32)" -e PUBLIC_URL=http://localhost:4000 -e ADMIN_EMAIL=you@example.com \
  ghcr.io/statzy-ai/statzy
docker logs statzy
```

Keep the value of `SECRET_KEY`: a new container needs the same one to read what the volume holds. When one process is no longer enough, or to have it all in a server you already back up, [move it to PostgreSQL](#from-the-embedded-database-to-postgresql).

### Check the image

The image holds the credentials of your databases, so each one is signed when it is published, by the project's release workflow and without a key anyone keeps (Sigstore). With [cosign](https://docs.sigstore.dev/cosign/system_config/installation/), this says whether a version was made there and not touched since:

```bash
cosign verify ghcr.io/statzy-ai/statzy:0.4.2 \
  --certificate-identity https://github.com/statzy-ai/statzy/.github/workflows/release.yml@refs/tags/v0.4.2 \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

It also carries the proof of which commit it was built from (`gh attestation verify oci://ghcr.io/statzy-ai/statzy:0.4.2 --repo statzy-ai/statzy`) and the list of the packages in it (`docker buildx imagetools inspect ghcr.io/statzy-ai/statzy:0.4.2 --format '{{ json .SBOM }}'`). Images are signed from version 0.4.0.

## Running it

- `docker compose up` in `deploy/` runs the platform with its PostgreSQL. On the first start it creates the installation admin named in `ADMIN_EMAIL` and gives a link to choose their password: by email when `SMTP_URL` is set (the log then only says it was sent, and `user reset-link` prints another if it does not arrive), in the log otherwise.
- The container runs as an unprivileged user and only answers to the host name of `PUBLIC_URL` (plus localhost and any `ALLOWED_HOSTS`). `/health`, `/health/ready` and `/metrics` answer whatever host a probe or a scraper names (the server's IP, an internal name): they carry no session, and `/metrics` asks for its token.
- `/health` answers 200 when the server and its database answer, 503 otherwise. `/health/ready` also answers 503 when background jobs (scheduled extracts) wait more than ten minutes past their time, for a load balancer or an orchestrator that should stop sending people to a server that is behind. Once an hour the platform deletes ended sessions, old password links, invitations closed for 90 days, ended brake windows, expired share-link unlock keys, share links closed long ago, single sign-ons that never came back from the provider, assistant answers whose server stopped, cached dashboard data past its time (and the oldest beyond 256 MB) and query slots whose server stopped, jobs for database agents whose server stopped, notices of an open draft no longer heard from, files of uploaded pages no version draws any more, background jobs finished more than 30 days ago, OAuth requests, codes, permissions and tokens past their time, and the bell's notices after 90 days; it marks as failed the applications' actions still running 15 minutes after they were confirmed (their server stopped: they may have run); and, as each organization chose, assistant conversations, the query log (with the calls to applications' tools) and the activity log past their time, with who opened which dashboard. It deletes 5,000 rows at a time, so the first sweep after an organization shortens how long it keeps something does not hold one long delete.
- **Who reads what, by area.** In **Settings › Connections**, a team lead gives an area of the team its own database user on a connection (tried before it is saved), or no access. Its members' queries run as that user everywhere: dashboards, the assistant, Claude, deliveries and share links (as whoever made them). The database's privileges and row policies decide which tables and rows they read, so no way of writing a query gets around them; cached results are kept per user. See [docs/row-access.md](row-access.md) for ClickHouse and PostgreSQL examples.
- **Databases in another network.** When a database is somewhere the platform cannot reach (an office, a datacenter behind a VPN), a team lead adds a **database agent** on the team's **Database agents** tab and runs it there: `node dist/cli.js agent` (or the platform's image) with `AGENT_URL`, the token shown once, and `AGENT_ALLOW`, the `host:port` of each database it may reach. The agent only calls out to the platform over https, so no port needs opening, and it refuses any other address. A connection then chooses **Reached: Through the agent**; its datasets, dashboards, assistant, deliveries and area users work as on a direct connection, with the platform's own connector running in the database's network. The page shows whether each agent is connected, from where and what goes through it; a new token stops the one in use at once. See [docs/agents.md](agents.md) for Docker, a service and how it keeps credentials safe.
- **How long data is kept.** In **Settings** (the organization's page), an organization admin chooses how long assistant conversations are kept (from a month to two years, or as long as the organization exists: the default), the query log (a week to a year; 90 days by default) and the activity log (three months to five years, or always: the default). Conversations count from their last message and go with their evidence, attached files and ratings, shared investigations too; one the assistant is answering waits, and a reference question of the team stays until a lead takes it off the list. Spending on the assistant is kept, without what was asked. Keeping less is confirmed first, and every change is in the activity log. To erase what is kept about one person, see [Erasing a person](#erasing-a-person).
- **Metrics.** With `METRICS_TOKEN` set (24 characters or more), `/metrics` answers a scraper that sends it as a bearer token, in Prometheus' text format: requests and their time by part of the platform (web API, MCP, frame, public pages), queries on the teams' connections and their time by what asked for them, the dashboard cache (hits, shared and misses), the assistant's calls, tokens and cost, its calls to the applications' tools by outcome, emails sent and refused, scheduled extracts and tables read again from their address by outcome, background jobs by kind and outcome and how late they started, pages the server's browser drew and their time, the platform's own database statements and their time by kind, rows the housekeeping deleted and its steps that failed (each table is cleaned on its own, so one that fails does not stop the others; the log says which), and at the moment whether the database answers, open sessions and answers being written. Each server process counts from its start; labels never carry names, addresses or what people typed. Without the token, `/metrics` does not exist.


## Erasing a person

When someone asks for their data to be erased, or leaves and nothing about them should stay:

1. Take them out of whatever brings people in: the organization's directory (SCIM) and its single sign-on. Otherwise they are created again the next time it sends its people, or they sign in. The command refuses while a directory still sends them.
2. If they are the only lead of a team, the only admin of an organization or the installation's only admin, name someone else first.
3. Run `pnpm run cli user erase --email ana@example.com`. It changes nothing: it says what it would delete and what it would keep.
4. Run it again with `--force`. It cannot be undone. `--name "Former colleague"` chooses what is left in the place of their name ("Erased person" without it).

| | What happens |
|---|---|
| Their name and address | Replaced by the name you choose and a made-up address that nobody can use, on their account and in what the platform wrote about them: the activity log, other people's notifications, emails waiting to be sent |
| Deleted | How they signed in (password, two-step, passkeys, single sign-on, sessions, the network addresses they signed in from), their tokens and connected applications, invitations to them, notifications, favourites, saved questions, notes to the assistant, deliveries to themselves, and the conversations with the assistant they shared with nobody |
| Kept, without their name | What they made for their teams: dashboards and their versions, datasets, metrics, comments, conversations shared with the team, what they spent on the assistant, and the entries of the activity log and of the query log. Someone else's work depends on the first ones, and the logs are the organization's record of what was done; how long it keeps them is [its choice](#running-it) |
| Stopped | What they scheduled, until a lead hands it over; the links they shared |

A private dashboard of theirs can be opened by the leads of its team, as that of anyone who left. If they come back, they are someone new.

The platform does not rewrite what people wrote. When it finishes, the command lists where their address or their full name is still written, by table and how many rows (a comment, a guide, a question to the assistant, the text of a query): change it where it matters.

What has already left the platform is out of its reach: [backups](#backups) made before (they expire when you delete them; after restoring one, erase the person again), emails already delivered, messages in the teams' channels, and what the activity log's receiver was sent.

## Several processes

One process is enough for most installations. To run more (for more people, or to restart one at a time), they need PostgreSQL (`DATABASE_URL`): the embedded database opens in one process only ([moving to PostgreSQL](#from-the-embedded-database-to-postgresql) takes one command). Every process may run the background work: each job and each due delivery, extract or investigation is claimed by one process, so none runs twice, and a process that stops gives its running jobs back to the queue (one that dies, after two minutes). To keep that work off the processes that answer people, set `BACKGROUND=off` on them and leave it on in at least one other process: with it off everywhere, nothing is delivered, extracted or cleaned up.

With `DATABASE_URL`, what the processes must agree on lives in the database: dashboard results, the queries running on each connection (so its limit holds for all of them together), the queries waiting for a database agent, and which conversation the assistant is answering. A team's imported files are a file on disk that one process opens at a time: while one has them open (until ten minutes after their last use), another that needs them says they are open in another process. With several processes, keep imports, extracts and queries on imported files to one of them, or expect that answer now and then.

## From the embedded database to PostgreSQL

An installation that began on the embedded database moves to a PostgreSQL server with everything it holds: people, teams, dashboards with their versions, conversations, history.

1. Create an empty database on the PostgreSQL server, and make a backup ([Backups](#backups)).
2. Stop the server, and set `DATABASE_URL` to the new database.
3. Run `pnpm run cli database move`, with the `DATA_DIR` of the installation. With the image, in a container of its own on the same volume:

   ```bash
   docker run --rm -v statzy-data:/app/data -e SECRET_KEY="<the one it has>" \
     -e DATABASE_URL=postgres://user@host:5432/database -e PGPASSWORD="<password>" \
     ghcr.io/statzy-ai/statzy node dist/cli.js database move
   ```

4. Start the server with that `DATABASE_URL`, the same `SECRET_KEY` and the same `DATA_DIR`: the files teams imported and the plugins installed from the gallery stay there, they are not in the database.

All of it is one transaction: every table is compared with the original (how many rows, and a hash of each) before anything is kept, and when something fails the PostgreSQL database is left without a row. The embedded database is only read, so until you delete `DATA_DIR/pg` the way back is to start without `DATABASE_URL` again; what changed on PostgreSQL since the move is not in it.

It refuses a database with other tables, or with an installation somebody already uses; one that a server only started on, with no people yet, is fine (stop that server first). An embedded database left by an older version is moved as it is and then brought to this one. `--to <postgres://user:password@host:5432/database>` says another address than `DATABASE_URL`, but a password written there shows in the machine's list of processes. There is no command for the way from PostgreSQL to the embedded database.

## Backups

`pnpm run cli backup --out <folder>` (`node dist/cli.js backup --out <folder>` in the image) writes a copy of the installation into a new folder: the database, the files teams imported, and the plugins installed from the gallery, with a `manifest.json` that lists each file with its hash and the fingerprint of the encryption key the copy needs (never the key itself).

- On the embedded database the server must be stopped: its folder is copied as it is.
- On PostgreSQL it runs `pg_dump --format=custom` (install the PostgreSQL client tools); without it, it says the command to run yourself. Imported files are copied as they are: back up while nobody imports a file, or with the server stopped.
- Keep `SECRET_KEY` apart from the backups: a backup without it cannot open the keys and passwords it holds, and the key without the backup is useless to whoever finds it.

`backup verify <folder>` checks every file against the manifest. `restore --from <folder>` puts a backup back: it is refused when the key it needs is neither `SECRET_KEY` nor `SECRET_KEY_PREVIOUS`, when the backup comes from a newer version, when it holds the other kind of database (embedded or PostgreSQL), when a file does not match, or when there is a database already (`--force` replaces it). Imported files and installed plugins already in the data folder are always kept aside, `--force` or not; with `--force` the embedded database too (each renamed `*.before-restore-<time>`), and on PostgreSQL the `public` schema is renamed `public_before_restore_<time>` before `pg_restore` runs: drop it once the restored installation works. The database is then brought to this version.

A nightly copy with cron, and a drill worth doing once: restore the latest copy into a spare installation and sign in. In a crontab, `%` must be written `\%`, and `docker compose exec` needs `-T` (cron gives it no terminal):

```bash
# From the source code:
0 3 * * * cd /opt/statzy && node dist/cli.js backup --out /backups/statzy-$(date +\%F) && node dist/cli.js backup verify /backups/statzy-$(date +\%F)
# With Docker (the folder is in the app-data volume: copy it off the machine afterwards):
0 3 * * * cd /opt/statzy/deploy && docker compose exec -T app node dist/cli.js backup --out /app/data/backups/$(date +\%F)
```

The backup folder and its files can be read only by the user that made them: they hold the whole installation. A file in the folder that the manifest does not list (added after the backup was made) makes `backup verify` and `restore` refuse it. The database password never appears on `pg_dump`'s or `pg_restore`'s command line: it is given to them in `PGPASSWORD`.

## Upgrade

1. Back up first (above): an upgrade changes the database, and the way back is that backup.
2. Get the new version: `git pull` in the source folder, then with Docker `docker compose up -d` in `deploy/`, which downloads the image of that version (`docker compose build` before it if you run your own changes; without the source, download the release's `compose.yaml` again); from the source code, `pnpm install`, `pnpm run build`, `npx playwright install chromium` if it draws PDFs with Playwright's browser (it downloads nothing when that version is already there), and a restart.
3. On start, the server brings the database to the new version (the log lists each change it applies) before it answers anyone. With several processes, upgrade them all: the database is changed by the first that starts.

The changes of each version are in [CHANGELOG.md](../CHANGELOG.md), with what to do before or after when a version needs it.

Going back to an older version: it refuses a database a newer one changed ("upgraded by a newer version of the platform"), so a downgrade is a restore of the backup made before the upgrade, with the older version (`restore --from <folder> --force`). What changed since that backup is lost.

## Configuration

With Docker the variables go in `deploy/.env` (see its `.env.example`); from the source code, copy `.env.example` to `.env` at the root. A variable left empty (`LOCALE=`) counts as unset.

| Variable | Purpose |
|---|---|
| `HOST`, `PORT` | Where the server listens. Default `127.0.0.1:4000` |
| `PUBLIC_URL` | Address people use, for links, and the address AI clients connect to with OAuth (`PUBLIC_URL/mcp`; the issuer of its tokens is `PUBLIC_URL`, so changing it disconnects them). Default `http://HOST:PORT` |
| `TRUST_PROXY` | Number of reverse proxies in front of the platform (nginx, a load balancer). Brakes on guessing count per visitor's address: with 0 (default) it is the connection's; behind proxies it is read from `X-Forwarded-For`, that many entries from the right. Set it to 1 behind one proxy; do not set it without a proxy, or visitors could write their own address. An organization's allowed networks read the same address |
| `LOG_FORMAT` | `text` (default): readable lines. `json`: one JSON object per line (time, level, scope, message and fields), for a log collector; it adds a line per answered request. Every line of a request carries its id, which the answer gives in `X-Request-Id` and an unexpected error quotes as its reference |
| `LOG_LEVEL` | `debug`, `info` (default), `warn` or `error`: lines below it are left out. With `debug`, the readable log also has a line per answered request. Both are read from `.env` too |
| `ALLOWED_HOSTS` | Extra host names to answer to (comma separated), added to the host of `PUBLIC_URL` and localhost. Used when `HOST` is not local |
| `DATABASE_URL` | PostgreSQL for the platform. Without it, the embedded one is used; [`database move`](#from-the-embedded-database-to-postgresql) takes an installation from one to the other. The password can go in `PGPASSWORD` instead of the address (Docker Compose does that) |
| `DATABASE_POOL_SIZE` | Connections each process keeps open to `DATABASE_URL`, from 1 to 200. Default 10. With several processes on one PostgreSQL, their sum must stay under its `max_connections` |
| `DATABASE_STATEMENT_TIMEOUT` | Seconds after which PostgreSQL stops a statement of the platform's own (not a team's query, which has its own limit), from 0 to 86400; 0 or unset: no limit. Migrations at start run under it too, so leave room for them. Only with `DATABASE_URL` |
| `DATA_DIR` | Folder of the embedded database and the development key |
| `SECRET_KEY` | Encryption key (32 bytes, base64). Required with `NODE_ENV=production` |
| `SECRET_KEY_PREVIOUS` | While `SECRET_KEY` is being replaced: the key (or keys, comma separated) it replaces, which still open what they sealed until `secret-key reseal` seals it again |
| `OUTBOUND_PRIVATE_NETWORKS` | Whether applications (MCP), identity providers, model APIs, files imported from an address, teams' channels (Slack, Teams, webhooks) and the organization's activity-log receiver may be on this machine or a private network (10.x, 172.16–31.x, 192.168.x, 100.64.x, 0.x, localhost, `::`, fc00::/7). On unless `off`; an installation hosting organizations it does not trust turns it off: with it on, a team lead can make the server post a channel's test to an https service inside its network. Databases are not affected. The machine's metadata service is never reached either way |
| `BACKGROUND` | Whether this process runs the background work: deliveries, investigations, budget alerts, extracts, refreshes of imported files, activity-log senders, dataset checks and the hourly housekeeping. On unless `off`, which makes a process that only answers requests (see [Several processes](#several-processes)) |
| `PLUGINS_DIR` | Folder of the plugins that come with the platform, and of any you add by hand; those installed from a gallery go in `DATA_DIR/plugins`. Default `./plugins` |
| `SERVER_PLUGINS` | Plugins whose server code may run in the server (their connectors and download formats), by folder name and comma separated, e.g. `excel,sqlite`; `none` for none. Unset or empty: the ones that ship with the platform (`bigquery`, `excel`, `snowflake`, `sqlite`, `sqlserver`). That code runs with the server's own rights, so name only plugins you trust |
| `PLUGIN_GALLERY` | Where the plugin gallery's index is: an https address (or `http://localhost`, `127.0.0.1` or `[::1]`, to try one of your own) or a file; `off` (or `none`) for none. Unset: the project's own (the `gallery` folder of its repository). Read only when an installation admin opens **Settings › Plugins** or runs `plugin gallery` |
| `PLUGIN_GALLERY_KEY` | The public key the gallery's index must be signed with, as `plugin sign` prints it: an index signed with another, or changed after, is refused. For a gallery of your own; the project's is always checked against the key in the code ([docs/plugins.md](plugins.md#what-a-gallery-is-trusted-with)) |
| `SQLITE_DIR` | Folder of SQLite database files the `sqlite` plugin may open, read-only; a connection names a file in it (`sqlite:sales.db`). Unset: no SQLite connection works |
| `TIMEZONE` | Time zone that defines "today" for date filters, for teams that set none. Default `UTC` |
| `LOCALE` | Language tag of the installation (`en-US`, `es-ES`; checked at start) (interface language and emails of people who have not chosen one: `en`, `es`, `pt`, `fr`; any other language means English) and number and date format in dashboards for teams that set none. Default `en-US` for numbers, dates and emails; unset, the web app speaks each browser's language to people who have not chosen one |
| `CURRENCY` | Currency of money figures (ISO 4217, such as `EUR`, `COP` or `MXN`) for teams that set none. Default `USD`. Team leads set their team's in **Settings**, and a dashboard can set its own |
| `SMTP_URL`, `MAIL_FROM` | Outgoing mail for invitations, password recovery and scheduled deliveries, e.g. `smtps://user:password@smtp.example.com:465` (percent-encode `#`, `@` and `/` in the password). Without them, admins copy the links and dashboards cannot be sent by email, nor posted to channels: deliveries run only with mail set up. The emails share a few connections to the server; add `pool=false` to the address for one connection per email |
| `PDF_BROWSER` | The browser that draws dashboards on the server, as PDF for scheduled deliveries and for **Download › PDF**, and as pictures the assistant looks at: the path to Chrome or Chromium, or `off`. Unset, Playwright's Chromium is used when it is installed (`npx playwright install chromium`). The Docker image sets `/usr/bin/chromium` |
| `PDF_BROWSER_SANDBOX` | `auto` (unset) or `required`. That browser runs in Chromium's sandbox; where the machine has none to give (a container without unprivileged user namespaces), `auto` starts it without one and says so in the log, while `required` draws nothing there (the PDF button then prints from the person's browser) |
| `ADMIN_EMAIL`, `ADMIN_NAME` | Installation admin created on start while the installation has none; a link to choose their password is mailed to them, or shown in the log when the installation sends no email |

## Command line

| Command | What it does |
|---|---|
| `show` | Organizations, teams, members, areas, connections, plugins and tokens |
| `org create`, `team create`, `team rename` | Create an organization or a team, or change a team's id or name |
| `org admin-add`, `org admin-remove` | Appoint or remove an organization admin |
| `admin grant`, `admin revoke` | Make a person an installation admin, or stop it |
| `user create`, `user password`, `user reset-link` | Create a person, set their password, or print a one-time link to set it |
| `user two-factor-off` | Take two-step sign-in off someone who lost their phone, their passkeys and their recovery codes |
| `user erase` | Erase a person who asks for it: says what it would do, and does it with `--force` ([Erasing a person](#erasing-a-person)) |
| `member set`, `member remove` | Give a role in a team (lead, editor, viewer) or remove it |
| `area create`, `area add` | Create an area in a team and add people to it |
| `token create`, `token revoke` | Personal tokens for the MCP server |
| `connection create`, `connection databases`, `connection limits`, `connection test` | Team connections, the databases they use, and their limits (seconds and rows per query, queries at once) |
| `plugin list`, `plugin enable`, `plugin disable` | Installed plugins and which teams use them |
| `plugin new`, `plugin check`, `plugin preview`, `plugin guide`, `plugin pack`, `plugin sign` | The plugin kit, without the database: a plugin to start from, a check that draws its examples, a live preview, the contract, a zip for a gallery, and the gallery's signature ([docs/plugins.md](plugins.md)) |
| `plugin gallery`, `plugin install`, `plugin remove` | The plugin gallery: what it offers, installing (checked first) or removing one in `DATA_DIR/plugins`; it applies at the next start |
| `backup`, `backup verify`, `restore` | A copy of the installation, checked against its manifest, and putting one back ([Backups](#backups)) |
| `database move` | Takes the installation from the embedded database to PostgreSQL ([how](#from-the-embedded-database-to-postgresql)) |
| `dashboard export`, `dashboard import` | A dashboard as files, as a member of the team: its page, the datasets it reads, the team's components and images it uses, never data; and imported into a team as a draft, with `--dry-run` to see what it would do first ([docs/dashboards-as-files.md](dashboards-as-files.md)) |
| `secret-key reseal` | After replacing `SECRET_KEY`: seals every kept secret again with the new key |
| `agent` | The database agent, without the platform's database: run in another network with `AGENT_URL`, `AGENT_TOKEN` and `AGENT_ALLOW` ([docs/agents.md](agents.md)) |

Run `pnpm run cli help` for the options; a command refuses an option it does not take. What a command changes (a role, an admin, a token, a connection, a reset link) is recorded in the activity log of the organizations concerned, shown as done by **the command line**.
