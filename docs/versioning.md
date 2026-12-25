# Versions, and what you can count on

Statzy is a young project, before its version 1.0. This page says what a version number promises, which parts others can build on, which are settled and which may still change, and how to go from one version to another.

## What a number says

- **`0.4.1`** fixes `0.4.0`. It changes nothing you have to act on.
- **`0.5.0`** brings new things, and may change any of what follows. When it does, [CHANGELOG.md](../CHANGELOG.md) says so first, under **Upgrade notes**, with what to do.
- **From `1.0.0`**, a change that breaks something in the next section waits for the next major version.

Fixes, those of security included, go into the latest version. Older ones are not patched.

## What others can build on

| What | What you can count on until 1.0 |
|---|---|
| The read API, `/api/v1` ([api.md](api.md)) | Its routes and the fields they answer stay. New ones may appear: ignore the ones you do not know |
| Share links and embedded dashboards ([embedding.md](embedding.md)) | A link made today keeps opening, on the web and inside another site, until someone closes it, it expires, or whoever made it can no longer edit the dashboard |
| Plugins, and a team's own components ([plugins.md](plugins.md#contract-versions)) | The contract they are written for has a number of its own. A plugin written for an older one loads as it did |
| Dashboards as files ([dashboards-as-files.md](dashboards-as-files.md)) | The format has its own number too. A file of a format newer than the server's is refused, with a message, never read halfway |
| The directory, `/scim/v2` ([scim.md](scim.md)) | It follows SCIM 2.0 |
| Settings, the command line and the names of the metrics ([install.md](install.md)) | A name that changes is in the upgrade notes |
| The tools for AI clients, `/mcp` | Their names and what they take change often. An AI client reads them each time it connects, so it needs nothing from you; a script that calls them by name does. For scripts there is the read API |
| Database agents ([agents.md](agents.md)) | Run the same version on both sides. Two different ones are not tested together |

Everything else is the platform's own and changes without notice: the web app's API (`/api/…` other than `/api/v1`), the tables of its database, the messages between the app and the frame.

## Names that stay

Some names are older than the project's own, and they are permanent. Dashboards, scripts and alert rules hold them, and a new name would break those for nothing. They will not become `statzy`, not at 1.0 either.

| Name | Where it is |
|---|---|
| `pt-…` | The components in a dashboard's page (`<pt-table>`), and the messages between an embedded dashboard and the site that shows it (`pt-embed-ready`) |
| `pt_…` | How the tokens of people and service accounts begin, and the cookies of a session (`pt_session`) |
| `platform_…` | The metrics of `/metrics` |
| `platform` | The contract's number in a plugin's manifest, and `window.platform` in the frame |
| `dashboards` | The project, the database and its user in `deploy/compose.yaml`, and so the volumes where Docker keeps the data |

What is added from now on takes the name `statzy` where it needs one, as the `X-Statzy-Signature` header of the webhooks does.

## How settled each part is

**Settled** means people rely on it, and a change that breaks it needs a strong reason and an upgrade note. **May change** means it works and is tested, and we are still learning how it should be. **On trial** means it may be changed at will, or taken out.

| Part | Settled | May change | On trial |
|---|---|---|---|
| Dashboards | Reading, filters, editing by hand, drafts and publishing, versions, comments, PDF and downloads | Design systems, templates, pages made outside the platform, dashboards as files | |
| Data | ClickHouse, PostgreSQL, MySQL and MariaDB; datasets and their versions; imported CSV and Excel files | SQL Server and SQLite; database users by area; database agents; scheduled extracts; checks of a dataset's data; the metric catalog | BigQuery and Snowflake, which have been tried only against an emulator and a stand-in server; Google Sheets |
| Sharing | Links, embedding, scheduled deliveries by email | Alerts; Slack, Teams and webhooks; signed views; push notifications | |
| People | Organizations, teams, roles; passwords and two-step sign-in; the activity log | Single sign-on with OpenID Connect and SAML, tried with Keycloak and not yet with Microsoft Entra ID or Okta; the directory (SCIM); passkeys; service accounts | |
| The assistant | Conversations on a dashboard, and drafts it makes | Its tools, its instructions, the models offered; the analysis page; scheduled questions; the team's guides; applications (MCP) and their actions | Handing questions to helpers; what it remembers; verified answers and their monthly run |
| Extending it | The core components | Plugins, themes and the team's own components; the read API; the tools for AI clients | The plugin gallery |

A part moves to the left when enough people use it for its mistakes to have been found, so [telling us how it went](https://github.com/statzy-ai/statzy/issues) helps, above all with what is on trial.

What is on trial and nobody wants can be left out: `SERVER_PLUGINS` names the connectors that load, and `PLUGIN_GALLERY=off` closes the gallery ([install.md](install.md#configuration)).

## From one version to another

- **Forward, any jump.** A version brings the database of any earlier one up to date when it starts, one change after another. There is no need to go through the versions in between, but read the upgrade notes of all of them.
- **Back, only with a backup.** A database a newer version changed is refused by an older one, so the way back is the backup made before upgrading ([install.md](install.md#upgrade)).
- **Several processes** on one database run the same version: upgrade them together.
