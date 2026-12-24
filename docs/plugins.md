# Plugins

A plugin adds to the platform without changing its code. It can add seven things:

- **Components** that draw what a dashboard shows: charts, tables, figures. They run in the dashboard's isolated frame. Team leads turn a plugin's components on for their team.
- **Themes**: design tokens (accent, chart colors, type, corners, cards, tables). An organization admin adds one to the organization's design systems, as a copy to change.
- **Connectors** to kinds of database the platform does not have.
- **Download formats** for data, besides CSV.
- **Templates**: dashboards to start from for a line of work, with sample data to try them on (a *template pack*).
- **Guides** for the assistant, which a team lead adds to the team's guides.
- **Data files** its components draw with: a map's geography (the countries of the world, or the regions inside a country), which a page loads only when a component draws with it.

Connectors and formats are code that runs in the server, with the server's own rights. So that code is loaded only for the plugins whoever runs the server names in `SERVER_PLUGINS` (unset: the ones that ship with the platform, `bigquery`, `excel`, `snowflake`, `sqlite` and `sqlserver`). Themes are data, and components run sandboxed.

Components also come from a team's own components (written by the assistant and approved by a team lead). Everything follows the same contract, version 3 (version 2 added templates and guides, version 3 data files; a plugin written for an older version loads as it did).

## A plugin

A folder in the plugins folder (`PLUGINS_DIR`, `plugins` by default), named as the plugin:

- `plugin.json`: the manifest. Its fields:
  - `name` (the folder's), `version`, `title`, `description`;
  - `platform`: the contract version it was written for: a whole number (1 when left out; 2 for a plugin with templates or guides; 3 for one with data files), or major and minor in quotes (`"3.1"`) for one that uses something a minor version added (the table below);
  - any of `components`, `themes`, `connectors`, `formats`, `templates`, `guides` and `files`, at least one;
  - `entry`: the browser script that draws the components;
  - `server`: the server module with the connectors and formats;
  - `translations`: what people read in other languages, by language code. The manifest's own texts are English, and the assistant always reads those:

    ```json
    "translations": {
      "es": {
        "title": "Temas",
        "description": "Tres estilos de los que partir…",
        "connectors": { "sqlite": { "title": "SQLite", "description": "…" } },
        "themes": { "ledger": { "name": "Libro de cuentas", "description": "…" } },
        "formats": { "xlsx": { "title": "Excel" } },
        "templates": { "support-desk": { "title": "Mesa de soporte", "description": "…", "good_for": "…" } },
        "files": { "es-provinces": { "title": "España · provincias" } }
      }
    }
    ```

    Each part is optional, and a translation may only name connectors, themes, formats, templates and files the plugin has. The interface shows them in its language, and the English text where a plugin gives none.

  A plugin written for a newer contract than the server knows, major or minor, is not loaded, and the log says why (the version is read before the other fields, so the log names it rather than a field the server does not know yet). So is one that reuses a component tag, connector kind, address scheme, format or data file name of a plugin loaded before it, or of the platform.
- the entry file: plain JavaScript run inside the dashboard's isolated frame.
- the server module: an ES module, in a folder of its own (`server/`): the platform never sends that folder to browsers. A server module beside `plugin.json` is refused, since the files it imports from there would be sent to them.
- `sample-data.json` (for the kit): data sources by name, `{ "columns": [{ "name", "type" }], "rows": [[…]] }`, to draw the examples and try the formats with. Up to 40 sources of up to 200 rows; give every source an example names. The core plugin's (`plugins/core/sample-data.json`) is a working one.

The built-in `core` plugin is enabled for every team; team leads enable the others' components in their team's settings. Themes, connectors and formats are there for every team. Tags starting with `pt-x-` are for teams' own components: plugins cannot use them.

### Contract versions

| Version | What it added |
|---|---|
| 1 | Components, themes, connectors and download formats |
| 2 | Templates and guides; attributes marked `text` |
| 3 | Data files (`files`, read with `ctx.file(name)`); `render` may return a promise |
| 3.1 | The figures a component writes itself (`figures`), so a page that says them again beside it is warned |
| 3.2 | A component's own words (`messages`) and its shape while its data is on the way (`skeleton`) in its definition; `ctx.language`; `platform.addStyle` |
| 3.3 | What a connector reaches its database through (`network`: `lookup` and `fetch`), which checks where each connection goes |
| 3.4 | `charts: 'basic'` in a component's definition, for one that draws with what the core components do; an older server loads the whole chart library, so nothing has to ask for this version |

The minor number rises with each addition older plugins do not need, such as a manifest field or a member of the render context; the major, when something older plugins relied on changes. In the frame, `window.platform.version` and `window.platform.minor` say which contract a page is drawn under, so a component can use an addition where it is there and do without it elsewhere. A plugin that needs an addition says so, `"platform": "3.1"`, and an older server or gallery install says to update the platform instead of refusing what it does not know.

## Themes

`themes`: a list of `{ id, name, description?, tokens }`. The tokens are a design system's:

- `accent`: `#rrggbb`, at least 4.5:1 on the page;
- `palette`: 3 to 8 different chart colors;
- `font`: `geist`, `system`, `serif` or `mono`;
- `display`: `space-grotesk`, `body` or `serif`;
- `radius`: 4, 6, 8 or 12;
- `cards`: `border`, `shadow` or `flat`;
- `tables`: `lines` or `stripes`.

A theme whose tokens do not pass keeps the plugin from loading, and the log says why. Organization admins see the themes under **Design systems › Themes from plugins**. **Add** opens the editor with the theme, to save it as one of the organization's.

## Connectors

`connectors`: a list of kinds of database. Each one has:

- `kind`: lowercase letters and digits;
- `title`, `description`;
- `schemes`: the address schemes that pick it, such as `sqlite` for `sqlite:sales.db`;
- `example`: an address, as the connection form shows it;
- `sql`: `clickhouse`, `postgres`, `mysql`, `tsql` (SQL Server's), `bigquery` (GoogleSQL) or `snowflake`. This is whose read-only checks, quoting and `{name:Type}` reading its SQL follows. Not `duckdb`: its check only reads that a query is one read statement, which is enough for the platform's own imported files (a DuckDB that reaches nothing else), not for a plugin's database;
- `placeholder`: `?`, `$1`, `:name` or `@name`, how its driver takes values;
- `notes`: for whoever writes its SQL (the assistant): how it differs from that dialect;
- `credentials`: `false` when it has no user or password, such as a file;
- `billed`: `true` when every query costs money, as on BigQuery or Snowflake. The platform's own checks (each dataset's columns, once a day) leave such connections out, since a query for no rows is billed there too;
- `port`: for a database on a server, the port of an address that names none (SQL Server's 1433). With it, a [database agent](agents.md) can reach the kind in another network, running the plugin from its own copy; without it (a file), the kind is read on the platform's server only.

The server module exports `connectors`, by kind:

```js
export const connectors = {
  sqlite: {
    connect(settings, password, network) {
      // settings: { url, username, databases, defaultDatabase, timeoutMs, maxRows }
      // network: { lookup, fetch } (contract 3.3): what a database on a server is reached through
      return {
        databases() {},                                          // ['main']: what the credential can read
        tables(databases) {},                                    // [{ database, name, rows?, comment?, engine? }]
        columns(database, table) {},                             // [{ name, type, comment? }]
        query(sql, values, { maxRows, maxBytes, timeoutMs, signal, types }) {},   // { columns: [{ name, type }], rows: [[…]] }
        sample(database, table, rows, { timeoutMs, signal }) {},    // optional: the first rows without a query
        close() {},
      };
    },
  },
};
```

Each of them may return a promise. The platform keeps the rest:

- the SQL has passed the read-only checks of the dialect in `sql` (one statement that only reads, tables of the team's databases);
- its `{name:Type}` placeholders are written as the connector's `placeholder`, with the values in `values`. A list (`Array(…)`) is one value per item; an empty one is NULL. `types` gives each value's type as its placeholder said it, without `Nullable` or `Array` (`String`, `Int64`, `Float64`, `Decimal(18,2)`, `Date`, `DateTime`, `Bool`, `UUID`), in the shape of `values`;
- the answer is held to the connection's limits: queries at once (counted across every server process, as for the built-in connectors), its time limit (past it the query is refused and `signal` aborts), rows and bytes (the rest is cut and marked). `maxBytes` is about what the platform keeps of the answer, its rows as JSON: a connector that reads rows or pages as they come can stop keeping them there, instead of holding every row first, as `sqlserver`, `bigquery` and `snowflake` do;
- values become what the rest of the platform keeps: big integers as numbers when exact, dates as text, binary as hex;
- an error becomes a message in its own words, the plugin's title first. Write messages that say what to do.

A connector that reaches a server opens its connections through `network`, so that where the address leads is checked each time and not only when the connection was saved. A name can be pointed somewhere else afterwards, and one place must never answer: the machine's metadata service, which on a cloud server hands out the machine's credentials.

- `network.fetch` is `fetch`, for a database reached over HTTP: each address is checked, and each redirect, and credentials do not follow a redirect to another site. The `snowflake` and `bigquery` plugins use it.
- `network.lookup` is a name lookup for sockets, in the shape of Node's: `net.connect({ host, port, lookup: network.lookup })`, `new https.Agent({ lookup: network.lookup })`, or the option a driver has for it. The `sqlserver` plugin opens its sockets with it.

Name column types in words the dashboards read, so numbers and dates are told apart:

- numbers: `INTEGER`, `BIGINT`, `REAL`, `DOUBLE`, `NUMERIC`, `Int64`, `Float64`;
- dates: `DATE`;
- times: `TIMESTAMP`, `DateTime`.

Code that blocks (a synchronous driver) stops the whole server while it runs. Run it elsewhere, so a query past its time limit can be stopped. The `sqlite` plugin runs each query in a process of its own, and ends it at its limit. The `sqlserver` plugin is one for a database on a server: its connections are reused, and a query past its limit is cancelled on the server ([docs/sqlserver.md](sqlserver.md)). `sample` gives a table's first rows when the database can without a query: the `bigquery` plugin reads them free, where `SELECT * … LIMIT` would bill the whole table ([docs/bigquery.md](bigquery.md)).

## Download formats

`formats`: a list of `{ id, title, extension, contentType }`. The server module exports `formats`, by id:

```js
export const formats = {
  xlsx: {
    write({ title, columns, rows, locale }) {
      // columns: [{ name, type }]; rows: [[…]] in the columns' order
      return bytes; // a Uint8Array or a string
    },
  },
};
```

A format appears next to CSV:

- where a page downloads a data source (it asks which format when there is more than CSV), in a detail list and on a share link;
- in a scheduled delivery, as the format of the attached data. A delivery whose format is gone sends CSV.

Writing one file has 30 seconds, and only a writer that waits (an `async` function, or one that writes in a worker or another process) can be stopped there: one that works without pausing holds the whole server until it ends. Data is as people may read it: never put anything in a file that runs when it is opened (a formula, a macro).

## Templates and guides

A template pack is a plugin with `templates` and `guides` (contract 2: say `"platform": 2`, so that an older server says to update instead of refusing what it does not know). So is a plugin whose components mark attributes as `text`. The platform ships two, `support-desk` and `sales-pipeline`, as working examples.

`templates`: a list of `{ id, title, description, good_for, dashboard, sample }`:

- `good_for`: whose work it suits, in a sentence. People read it when they choose, and the assistant when it rebuilds the template.
- `dashboard`: a folder of the plugin holding the dashboard as a bundle, the format of dashboards as files (`manifest.json`, `dashboard.json`, `dashboard.html`, `datasets/…`; see [docs/dashboards-as-files.md](dashboards-as-files.md)). The easiest way to write one is to build the dashboard in a team on the sample data and export it (`pnpm run cli dashboard export`). It is drawn with blocks (not a page made outside), carries no team components, and its datasets run on one connection.
- `sample` (optional): a folder of CSV files, one per table, each named as its table. A template's tables and datasets are named `sample_<plugin>_…`, with the plugin's hyphens as underscores (`sample_support_desk_tickets`): trying a template never replaces a table or dataset of the team's own, nor another plugin's. With a sample, the datasets read those tables, on a connection of kind `files` (DuckDB's SQL).

Where teams meet them:

- **The creation wizard** lists them under "From plugins" in its template step, with what each is good for. Chosen, the assistant reads the template (`get_plugin_template`: its page, filters and what each data source held, with the sample's SQL) and rebuilds it on the team's own data, as it does a template another team shared. A template that draws its plugin's own components is offered only to teams that enabled the plugin; one that uses the built-in components only, to every team.
- **"Try it with its sample data"** (editors and leads) imports the sample's tables into the team's imported files, with their dates moved so that the last day is today, then the bundle on them: its datasets saved and its dashboard as a draft of the person, which opens. Trying it again moves the sample's dates again and keeps the dashboard as it is.

`guides`: folders of the plugin, each a skill folder with its `SKILL.md` (and any files it reads), as a team imports one. A team lead finds them under "Guides from plugins" in the team's guides and adds one; from then on it is the team's guide, to change or delete. One whose name the team already has is not added over it.

The texts of a template's dashboard are the pack's own (English in the shipped ones); its title, description and what it is good for take the plugin's `translations`.

## Data files

A plugin carries data its components draw with in `files` (contract 3: say `"platform": 3`): JSON files of its folder, which a page loads only when a component asks for one, instead of in a script every frame reads. A map's geography is one: the `maps` plugin keeps the countries of the world in `geo/world.json`, about 100 KB that a page without a map never loads.

`files`: a list of `{ name, path, kind, title, description, license }`:

- `name`: how components ask for it (`ctx.file('world')`). Names are the platform's, like component tags: a plugin that reuses one another plugin has is not loaded.
- `path`: a `.json` file inside the plugin's folder (never in its server module's folder), 8 MB at most.
- `kind` (optional): `map`, for a geography the map component draws. A component's `enum` attribute with `"files": "map"` takes the names of every map the team's plugins carry as its choices: `pt-map`'s `map` attribute offers `world`, and each map of regions installed.
- `title`, `description`: what it holds, and for a map how rows name its places; the assistant reads the description when it writes a page.
- `license`: where its contents come from and under what terms. A map must say it.

The server serves a file only by the name its manifest gives it (`/plugin-files/<plugin>/<name>`), and lists the files of the plugins a frame names in the frame's page, each with its version. The frame cannot fetch anything, so it asks the page around it, which fetches the file through its cache and hands it over; the server's browser (paper, pictures) does the same. A page with a map counts as drawn once its map arrived.

A map file is TopoJSON (its first object) or GeoJSON (a `FeatureCollection`) of polygons. Each place's properties: `code` (how rows name it; unique in the map), `name` (shown), and optionally `codes` and `names` (other codes and spellings rows may use). Rows are matched without accents or case, and a number with or without its leading zeros (`01` and `1`). A place whose code is two capital letters is a country: it is found, and shown, by its name in the page's language too.

A plugin's files go with its components to the teams that enable it. A plugin of files alone has nothing to enable, as one of themes has not: its files are every team's. Maps of regions are such plugins, one per country, in the gallery: `map-spain` adds Spain's provinces (`es-provinces`) and autonomous communities (`es-communities`), from Natural Earth (public domain). Each states where its shapes come from in `license` and in its README.

## The gallery

A gallery is an index of plugins others wrote: each one a zip at an address,
with its fingerprint (sha256). The platform reads the project's own gallery
(the `gallery` folder of its repository) unless `PLUGIN_GALLERY` names another
(an https address, an http one on this machine to try a gallery of your own, or
a file) or is `off` (or `none`).

Installation admins see it in **Settings › Plugins**, next to the
plugins the installation has. **Install** (or `pnpm run cli plugin install
<name>`, `--upgrade` for a newer version; an older one is refused) downloads the
zip and checks it before anything is written:

- its fingerprint and size are the ones the gallery gives;
- its files stay inside the plugin's folder and are of the kinds a plugin
  carries (code, styles, data, pictures, fonts, texts, and a template's SQL,
  blocks and CSV sample), within 60 MB, with the
  manifest at the top of the zip and its server code inside a `server` folder;
- its manifest loads as the server will read it, with the name, version, what
  it adds and whether it has server code that the gallery says;
- it clashes with nothing installed (a tag, a kind of database, a scheme, a
  format), and it is not one of the plugins that come with the platform.

It goes in `DATA_DIR/plugins`, kept with the rest of the data (a Docker
volume), and loads when the server starts again. Team leads then turn on its
components; its server code, if any, runs only if `SERVER_PLUGINS` names it.
**Remove** (`plugin remove <name>`) takes it out at the next start. A removed
plugin's folder, and the version an update replaces, stay until then: the running
server keeps sending dashboards the files of the plugins it loaded. Installing
and removing are in every organization's activity log.

### What a gallery is trusted with

The fingerprint proves the zip is the one its entry names: a zip changed or
damaged on the way, or on a server that only holds the files, is refused. The
signature proves who wrote the list of entries. The project's index is signed
with a key that is neither in its repository nor in its pipeline, and the
platform carries the public half: an index changed by someone who has the
repository and not the key is refused whole, and so is one with no signature.
A signature says who listed a plugin, not that its code is good, and an older
index the project signed is still one it signed.

To trust it less:

- Keep your own gallery. Copy the index and the zips you reviewed to a folder
  or an https address you control, and set `PLUGIN_GALLERY` to it. Or set
  `PLUGIN_GALLERY=off` and install none.
- Sign it, if it is at an address others could change: make a key with
  `openssl genpkey -algorithm ed25519 -out gallery-key.pem`, keep it away from
  the gallery, run `pnpm run cli plugin sign <index.json> --key
  gallery-key.pem` after each change, and set `PLUGIN_GALLERY_KEY` to the public
  key it prints. Without that setting a gallery of your own is read unsigned,
  and **Settings › Plugins** says so.
- Prefer plugins without server code. A plugin's components and themes run in
  the dashboard's sandboxed frame; its connectors and formats run in the
  server's process with its rights, and only when `SERVER_PLUGINS` names them,
  so leave them out of it until someone has read that code.

To publish one, `pnpm run cli plugin pack <folder> --index <gallery>/index.json`
writes its zip beside the index (or in the folder `--out` names) and adds (or
replaces) its entry. Write its version as numbers with dots (`1.4.2`): the
platform then offers only a newer one as an update. The same
files always make the same zip. It leaves out `node_modules` and files of other
kinds, and says which: a plugin from a gallery brings no installed packages, so
bundle what its server code needs into its own files. An index is JSON:

```json
{ "plugins": [ { "name": "gauge", "version": "1.0.0", "title": "Gauge", "description": "…",
  "platform": 1, "adds": ["components"], "server": false,
  "url": "gauge-1.0.0.zip", "sha256": "…", "size": 3116 } ],
  "signature": "…" }
```

`url` is absolute or relative to the index; `author`, `homepage` and
`license` are optional, and so is the signature in a gallery that asks for none:
adding a plugin takes it off, for whoever has the key to sign again. Any https address can host a gallery. The project's
takes plugins by pull request: see [gallery/README.md](../gallery/README.md).

## The kit

From the platform's folder, built (`pnpm build`):

- `pnpm run cli plugin new <name> [--dir <folder>]`: a new plugin with one working component, sample data and a README, to start from.
- `pnpm run cli plugin check <folder> [--pictures <folder>] [--browser <path>]`: reads it as the server will (manifest, where its files are, contract version, code that compiles, tags, kinds of database, schemes and formats no other plugin has, the platform's or one installed in `DATA_DIR/plugins`, themes' colors, templates' bundles and samples, guides' `SKILL.md`), loads its server module and writes a file in each format with the sample data, draws every component's example with the sample data, light and dark and at a phone's width, in a headless Chromium, and tries each template on its sample in a throwaway installation (a database in a temporary folder, deleted after) and draws its dashboard there, light and dark; it lists what is wrong and exits with an error when something is. `--pictures` keeps the drawings and the files.
- `pnpm run cli plugin preview <folder> [--port <n>]`: a page (http://127.0.0.1:4180 by default) that draws each example in the real frame, wide and narrow, light or dark, and draws it again on every save.
- `pnpm run cli plugin guide`: the contract, as below.
- `pnpm run cli plugin pack <folder> [--out <folder>] [--index <index.json>]`: the plugin as a zip for a gallery, and its entry (see the gallery above).
- `pnpm run cli plugin sign <index.json> --key <file>`: signs a gallery's index ([why](#what-a-gallery-is-trusted-with)).

None of them needs the platform's database. `check` (for components) and `preview` need a browser: Playwright's Chromium (`npx playwright install chromium`) or `--browser`.

## A team's own components

When no component fits, the assistant (or Claude over MCP) writes one for the team with `propose_component`: the same manifest and code, under a `pt-x-` tag, with sample data. The server checks it as a plugin's, compiles its code (without running it), draws it with its sample data and shows the assistant the picture, so it can fix what is wrong. Each proposal is a new version.

Drafts use the newest version at once. A team lead reviews each version in the team's settings (**Components**): drawn with its sample data, its settings, its code, approve or reject with a note. A published dashboard draws the approved version, and a dashboard using a component cannot be published while it, or a newer version of it, waits for review. Share links and deliveries draw the approved versions too. A component no dashboard uses can be deleted. Proposals and reviews are in the activity log.

The code runs only inside the frame, like a plugin's, and the frame keeps the first definition of a tag, so a team's code cannot replace a plugin's component.

## Writing a component

A component is a manifest (what it is, its attributes, an example) and code that draws it. It runs inside the dashboard's isolated frame: it gets its attributes and its data, and nothing else. No network (fetch, images by address and scripts are blocked), no cookies, no access to the page around the frame.

### The manifest

- tag: pt-… in lowercase letters, digits and hyphens. A team's own component starts with pt-x- (pt-x-cohort-grid); plugins never use pt-x-.
- title, description: what it shows and when to use it, for whoever writes pages (the assistant reads them to choose).
- attributes: by name (lowercase, hyphens), each { type, description, required?, values?, of?, min?, max?, default?, syntax?, text?, files? }. Types: string, number, boolean, enum, data, column, columns, format, condition, drill, edit, filters, tab, asset.
  - data: the name of one of the page's data sources. Most components have a required "data". A component that reads data names its main source "data" (where, money formats, filters and edit read that one); it may read more sources under other names.
  - column / columns / condition: a column (columns: a comma-separated list; condition: like "leads == 0" or "leads == 0 and status != 'won'") of the data source that the attribute named in "of" holds.
  - enum: one of "values". format: a number format (num, int, pct, money, money:EUR…). drill: a detail list of the page. edit: a table of the page's "edits", whose cells people may change.
  - files: for an enum whose choices are the data files of that kind the team's plugins carry ("map": the maps, such as world or a map of regions), without "values" of its own: each team gets the names of its own.
  - filters: filter:column pairs, comma separated (person:ext): a click sets each filter to that column's value in the row clicked. tab: one of the page's tabs.
  - syntax: for a string attribute written in a small language the platform knows, checked when a page is saved (its columns against the data source in "of", data by default): column-formats (revenue:money), name-formats (Revenue:money0), column-pairs (campaign:campaign_id), column-values (leads:all), input-columns (campaign_ref, brand:brand_name), lights (margin:up:0.3:0.15), compare (spend:spend_prev:down), ratios (ctr=clicks/impressions*100), tones (Paid:good), better (Revenue:up), dates (2026-12-25), colors (s6, neutral).
  - text: for a string attribute people read, so the page's translations change it: "words" (a label, a caption), "list" (labels comma separated, such as a table's headers) or "keyed" (key:Label items comma separated, more :parts after maybe, such as a switch's column:Label:format: only each Label is translated). Not with syntax: what the platform reads is never translated.
  - class, style, data-if and data-if-off (a data-if switched off) are every component's, and so is where (a condition on the rows of its "data") for one that reads data: do not declare them.
- example: one element using the component, as a page would write it: <pt-x-cohort-grid data="cohorts" row="month" value="retention"></pt-x-cohort-grid>.
- kind: what it mostly shows, for a template's picture in the gallery: "figures" (key figures), "table" (rows: a table, a list, a feed) or "chart" (anything else, and when left out).
- figures (contract 3.1: say "platform": "3.1"): the figures it writes itself, so that a page saying them again beside it is warned when saved. { "writes": what they are in a few words, "per_row": true when they are one per row of its data, which a table of the same data source would list again } for a component such as a ranking; { "card": true } for a card of one figure, the usual way a page says one again.

### The code

Plain JavaScript (no modules, no imports, no build step), calling once:

```js
platform.defineComponent('pt-x-cohort-grid', {
  charts: false,                         // it never draws with ctx.libs.echarts (see below)
  render(ctx) {
    const table = ctx.data();            // { columns: [{ name, type }], rows: [ { column: value } ], truncated }
    if (!table.rows.length) { ctx.el.textContent = ctx.t('data.empty'); return; }
    // … build DOM inside ctx.el …
    return () => { /* optional cleanup: timers, chart instances */ };
  },
});
```

Next to render, a definition may carry (contract 3.2: say "platform": "3.2"):
- messages: its own words, by language: { en: { 'x.empty': 'Nothing yet' }, es: { 'x.empty': 'Nada todavía' } }. ctx.t reads them before the platform's, in the viewer's language and then in English.
- skeleton: how it looks while its data is on the way: { shape: 'figure' } for a card with its label, 'rows' (rows: how many, six when left out), 'line' or 'bars' (lying across when the element says orientation="horizontal"); with no shape, a plain area. height: its height in pixels when the page gives none (280 when left out), so the block does not jump when the data arrives.
- platform.addStyle(css), called once, adds a style sheet for its components after the frame's, instead of a style element of its own.

A component whose charts are the usual ones may say `charts: 'basic'` (contract 3.4): a page where every component says it, or `false`, loads a chart library a third smaller. It has the bar, line, scatter, heatmap, treemap, sankey and custom series, with grid, tooltip, legend, visualMap, calendar, markLine and markArea, drawn as SVG. Another series or part is left out of the drawing without an error, so when in doubt, `true`.

The whole contract, with each member described, is `src/shared/component-context.ts` (`ComponentContext`, `ComponentImpl`). Plain JavaScript can still be checked against it, with a JSDoc line on the function that registers the components (`@param {import('…/component-context').ComponentImpl} impl`) and `checkJs`. The core plugin is written in TypeScript in `web/core` (a file per component, shared helpers in `web/core/shared`) and built into its `index.js` with `pnpm run build:core`.

What render(ctx) gets:
- ctx.el: the element to draw in (empty). Build with document.createElement and textContent; never innerHTML with values from the data.
- ctx.attr(name), ctx.number(name, fallback), ctx.bool(name, fallback), ctx.list(name): the attributes as written (bindings already filled in).
- ctx.data(attribute = 'data'): the data source an attribute names. When the page gives the component where="condition" (is_total == 0), ctx.data() has only the rows that match: the frame filters them, so the component needs no attribute of its own for it. ctx.kind(column): 'number', 'date', 'datetime' or 'text'.
- ctx.toNumber(value), ctx.aggregate(values, 'sum' | 'avg' | 'min' | 'max' | 'count' | 'first' | 'last'), ctx.test(condition, row): whether a row meets a condition as pages write them (comparisons such as leads == 0 or status in ('won', 'lost'), joined with and, or, not and parentheses; a missing value meets neither a comparison nor its not, as in SQL).
- ctx.format(value, format, rows?): a value as the page shows it, in its language and currency. ctx.isFormat(format) to refuse a wrong one. ctx.currencies(format, rows) and ctx.resolveFormat(format, rows): the currencies a money format uses over those rows, and the format with its currency fixed (money:COP), or null when they mix currencies.
- ctx.compact(value, format, rows?): the same value in its short form ($1.2M, 12.3K), for a figure too wide for its box.
- ctx.theme: { mode, color: { ink, muted, line, surface, sunken, accent, accentSoft, good, bad, warn, bg }, series: [colors in order], single, font }. Draw in these colors, never fixed ones: the page may be dark, or in another design system.
- ctx.libs.echarts: the chart library (ECharts 6), for charts. Use renderer 'svg', ctx.theme's colors, and dispose it in the cleanup. The frame loads the library only for a page that needs it: a definition with `charts: false` (next to render) says the component never uses it, and one with `charts: true`, or without the key, has it loaded before the page is drawn. ctx.onResize(callback) is called when the component's box changes size (width or height) after it is drawn.
- ctx.showError(message): replaces the drawing with an error box. Throwing does the same.
- ctx.width() and ctx.size: the component's width now, in pixels and as 'xs' (under 320), 'sm' (under 480), 'md' (under 720) or 'lg'. Read them again in ctx.onResize to change what is drawn when the room changes (labels, columns); for styles, each block is a size container, so "@container block (width < 480px) { … }" works in a plugin's style sheet.
- ctx.t(key, vars, fallback): text in the viewer's language, from the component's own words first (its definition's messages, below), then the platform's ('data.empty' is "No data for this selection."). In a fallback or a message, {name|one|other} picks the word that agrees with the number in vars.name ("{n} {n|row|rows}"). ctx.language (contract 3.2) is that language (en, es, pt, fr), which may differ from ctx.locale, the region numbers and dates are written in.
- ctx.mark(element, { label, column, row }): makes a part selectable (a cell, a bar); ctx.hover(point) does it for charts without an element per point.
- ctx.asset(id): an image uploaded to the dashboard (the value of an attribute of type asset; `logo` for the logo of its design system), as a data: address, or null when the page has none for it. The frame loads nothing from anywhere: images only arrive this way.
- ctx.file(name): a data file of the team's plugins (a map's geography: world, or a map of regions), parsed from its JSON, as a promise that fails with the reason when the page has none by that name. The frame asks its parent for it only then, and once: every component that reads it gets the same object, to read and never change. A component that waits for one returns the promise from render (resolving to its cleanup, if it has one): the page counts as drawn, for paper and pictures, once it settles. Meanwhile it keeps its room (a placeholder of its size), and before drawing what arrived it checks ctx.signal.aborted: true when this drawing was undone, the page drawn again.
- ctx.events(): the team's calendar for the days the page shows, in order: [{ day, end_day, label, kind }] (YYYY-MM-DD days, end_day null for one day; kind launch, incident, campaign, holiday or note), to mark dated events on a time chart. Empty on a share link, an embed or paper: the notes are the team's own.
- ctx.drill(name, inputs, title): opens a detail list the page declared. ctx.download(source, view?): downloads a data source as CSV; with a view ({ columns, headers, rows }) only what the component shows, in its order.
- ctx.setFilters(values, tab): sets the page's filters, by name, to these values (a list gets that one choice, a search that text, a date range that day, YYYY-MM-DD) and, with tab, opens that tab: for a view of one person, client or day. Only right after the person clicked or typed.
- ctx.editable(name): what the page lets people change in the editable table it declared ({ key, columns }), or undefined when this person may not change it (a viewer, a share link). ctx.saveEdit(name, key, values): saves a change the person just typed (key: the row's key columns; values: some of the columns); it settles when saved and the page's data is read again, and fails with the reason, to show by the cell. Only right after the person typed or clicked.

Good components:
- say "no data" when the rows are empty, and a clear error (ctx.showError) when an attribute names a column the data does not have;
- read numbers with ctx.toNumber and show them with ctx.format;
- stay readable at any width (the block may be a quarter of the page, or a phone): wrap, scroll a wide table inside the element, or shrink;
- use classes the frame's style sheet already has where they fit (kpi, kpi-label, kpi-value, num, muted, small, chip, good, bad, warn), their own through platform.addStyle, and inline styles with the theme's colors otherwise.
