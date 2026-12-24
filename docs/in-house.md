# What is written here, and what is not

Statzy runs on few libraries, so a fair part of it is code that other projects take from one. That has a price: nobody outside finds our mistakes for us. This page lists those parts, for whoever is going to change one, review one, or argue that a library would be better. For each: what it stands in for, the standard it follows and what it leaves out of it, which tests hold it to that standard, and when it should go.

**Before writing another one**, look for a library that is maintained, small, and does not bring a tree of others with it. Write it here when what we need is a small part of what a library does, or when the library would decide something that has to be ours (what a query may read, who a person is). Then add it to this page, with tests that somebody else's data can fail: the examples of the standard, files other programs wrote, a real server.

**What is never written here**: cryptography (Node's own), XML signatures (`@node-saml/node-saml`), JSON Web Tokens (`jose`), the reading of HTML and XML (`htmlparser2`), database drivers, SMTP (`nodemailer`), the MCP protocol, charts (ECharts).

## Signing in

A mistake here lets somebody in. These come first when there is time to review something.

### SAML 2.0 — `src/saml.ts`

The signature, the audience, the times and the request an answer names are checked by `@node-saml/node-saml`. Ours are the provider's metadata, what an answer says of a person, and refusing any document type before the library sees it.

- **Follows** SAML 2.0 core, the web browser profile, the HTTP-Redirect binding for requests and HTTP-POST for answers.
- **Leaves out** encrypted assertions, signed requests, single logout, and answers nobody asked for: a sign-in started at the provider begins again from here.
- **Held to it by** `test/saml-forgeries.test.ts`, which forges answers in the ways other implementations have fallen for: signature wrapping (XSW1 to XSW8), comments inside a name, entities and document types, the certificate used as a shared secret. `test/saml.test.ts` goes through whole sign-ins. Tried with Keycloak; not yet with Microsoft Entra ID or Okta.
- **Change it when** the library is upgraded, with those tests at hand. The signature should never come home.

### OpenID Connect, as a client — `src/sso.ts`

Instead of `openid-client`. The ID token is checked by `jose`.

- **Follows** OpenID Connect Core 1.0 (authorization code), Discovery 1.0 and PKCE (RFC 7636).
- **Leaves out** the implicit and hybrid flows, the UserInfo endpoint, encrypted ID tokens, client authentication with a key, and logout at the provider.
- **Held to it by** `test/sso.test.ts`, against a provider made in the test. The OpenID Foundation's conformance suite has not been run.
- **Change it when** a provider people use needs one of the things left out.

### Passkeys (WebAuthn) — `src/webauthn.ts`, `src/passkeys.ts`

Instead of `@simplewebauthn/server`.

- **Follows** the checks WebAuthn Level 3 asks of a site that does not verify attestation, with ES256, EdDSA (Ed25519) and RS256; the part of CBOR (RFC 8949) and COSE keys (RFC 9053) they need.
- **Leaves out** attestation: which make of authenticator somebody uses is their business. Passkeys are a second step after the password, never the only one, and are refused inside another site's frame.
- **Held to it by** the fifteen test vectors the specification publishes (`test/webauthn.test.ts`), an authenticator that breaks one rule at a time, and Chromium's own in the end-to-end tests.
- **Change it when** attestation is asked for, or passkeys are to be the only step.

### Codes from an app (TOTP) — `src/two-factor.ts`

Instead of `otplib`.

- **Follows** RFC 6238 with SHA-1, six digits and steps of 30 seconds, which is what authenticator apps take.
- **Leaves out** other hashes, lengths and steps.
- **Held to it by** the values of RFC 6238 (`test/two-factor.test.ts`), with each code good once.
- **Change it when** no reason is in sight: it is a few lines over Node's HMAC.

### Authorization server for AI clients (OAuth 2.1) — `src/oauth/`

Instead of `oidc-provider`, which is a whole identity provider with a store of its own. Here a permission is a row beside the person's tokens, and ends with their membership.

- **Follows** the OAuth 2.1 draft with PKCE S256 (RFC 7636), metadata (RFC 8414 and 9728), registration (RFC 7591), resources (RFC 8707), revocation (RFC 7009), addresses of installed apps (RFC 8252), and names itself in its answers (RFC 9207).
- **Leaves out** clients with a secret, the device flow, client credentials (service accounts are that), introspection, and changing a registration.
- **Held to it by** `test/oauth.test.ts`, each refusal included, with the example of RFC 7636. No outside conformance suite has been run.
- **Change it when** other things than AI clients need to sign in through Statzy.

### Directory (SCIM 2.0) — `src/scim.ts`, `src/http/scim.ts`

Instead of `scimmy`.

- **Follows** RFC 7643 and 7644 for `/Users` and `/Groups`; what it supports is listed in [scim.md](scim.md#what-the-server-supports) and in `/ServiceProviderConfig`.
- **Leaves out** bulk operations, sorting, ETags, and every filter but `eq` on five attributes.
- **Held to it by** `test/scim.test.ts`, with requests in the shapes Microsoft Entra ID and Okta document. Neither has been tried for real.
- **Change it when** a directory sends a filter or a change it refuses, and the list grows past what reads easily.

### Attempts per key — `src/limiter.ts`

Instead of `rate-limiter-flexible`. One statement in the platform's database, so every process counts the same and a restart forgets nothing.

- **Follows** no standard: a fixed window per key, counted before the work.
- **Leaves out** sliding windows and bursts.
- **Held to it by** `test/hardening.test.ts` (attempts sent all at once) and `test/two-factor.test.ts`.
- **Change it when** one key is counted hundreds of times a second: each count is a write.

## Data

### SQL checks — `src/sql-guard.ts`

Instead of a SQL parser such as `node-sql-parser` or `pgsql-parser`. It splits a query into tokens the way each database does, in seven dialects (ClickHouse, PostgreSQL, MySQL and MariaDB, SQL Server, BigQuery, Snowflake, DuckDB), and decides whether it is one read of the team's tables. A parser made by somebody else reads some texts differently from the database, and that difference is a way out. When a text can be read in two ways, it is refused.

- **Follows** each database's own rules for comments, strings, names and numbers, from its documentation and its behaviour.
- **Leaves out** understanding the query. It is the second line: the first is what the connection's database user can read. ClickHouse and PostgreSQL are also asked how they read each query, and their answer is checked too.
- **Held to it by** `test/guard.test.ts` and `test/guard-sql.test.ts`, and against real servers by `test/clickhouse-queries.test.ts`, `test/clickhouse-explain.test.ts` and `test/connectors-sql.test.ts`. There is no fuzzer yet.
- **Change it when** a database offers its own parser as a library. Until then, a new dialect needs the same tests against a real server.

### Excel workbooks — `src/files/xlsx.ts`, `src/files/formulas.ts`

Instead of SheetJS, whose new versions are no longer published on npm, or ExcelJS. Files come from anyone, so what reading one may cost had to have a limit: bytes unpacked, cells, steps of calculation.

- **Follows** Office Open XML (ECMA-376) for what is read: sheets, shared strings, number formats that make a date. Formulas are calculated only when the file holds no result for them, with 53 functions.
- **Leaves out** `.xls`, workbooks with a password, macros, styles, charts, pivot tables, names and array formulas. A cell it is not sure of stays empty and is counted.
- **Held to it by** `test/formula-cases.ts`, whose results Excel calculated, and `test/imports.test.ts` and `test/hardening.test.ts` for damaged and hostile files.
- **Change it when** people need what is left out more than twice.

### Zip archives — `src/zip.ts`

Instead of `yauzl`, `fflate` or `jszip`. Compression is Node's.

- **Follows** PKWARE's APPNOTE: entries stored or packed with deflate, names in UTF-8, checksums.
- **Leaves out** the 64-bit extension (archives over 4 GB), encryption, other kinds of compression, and names in older character sets, which come out with wrong accents.
- **Held to it by** `test/zip.test.ts`, with an archive another program wrote.
- **Change it when** an archive too large to hold in memory has to be read.

### CSV — `src/files/reading.ts`, `src/shared/csv.ts`

Instead of `papaparse` or `csv-parse`.

- **Follows** RFC 4180, with the separators, decimals and character sets Excel writes in each language.
- **Leaves out** comments, and escapes with a backslash.
- **Held to it by** `test/imports.test.ts` and, for what is written, `test/hardening.test.ts` (cells a spreadsheet would run as formulas).
- **Change it when** files too large to hold in memory are to be imported.

## The web app

### Addresses — `web/src/router.tsx`

Instead of React Router or TanStack Router. The app has tabs of its own, and each has an address: a page working in a tab behind changes its tab's address, never the browser's.

- **Leaves out** nested routes, data loaded by a route, and typed parameters.
- **Held to it by** `test/web/ui.test.tsx` and `test/web/tabs.test.tsx`.
- **Change it when** pages need pages inside them.

### What the server said, kept — `web/src/lib/query.ts`

Instead of TanStack Query. Every page reads through it, and a change made through the API invalidates by itself the reads it touches. What a form starts from is not kept once its page closes, so no old value is saved back.

- **Leaves out** lists read page by page, searches made as one types (these ask by themselves), changes shown before the server accepts them, and keeping anything between visits.
- **Held to it by** `test/web/query.test.tsx`.
- **Change it when** two of those four are needed.

### Texts — `web/src/i18n.ts`

Instead of `i18next` or `react-intl`. Each page brings its own texts in one language; a text without a translation is put in, in English, when the app is built, and `pnpm run texts` says which are missing.

- **Follows** the browser's `Intl` for plurals, numbers, dates and lists.
- **Leaves out** languages with more than two plural forms (Polish, Arabic), languages written from right to left, and the message format of ICU.
- **Held to it by** `test/web/i18n.test.ts` and `test/web/texts-by-page.test.ts`.
- **Change it when** the first of those languages is added.

### Markdown — `src/shared/markdown.ts`, `web/src/Markdown.tsx`

Instead of `react-markdown` or `marked`. It gives a tree that is drawn as elements, never HTML; each block knows its line, so a guide can be opened at one; and the time it takes grows with the text and no faster, whatever a model writes.

- **Follows** the part of CommonMark and of GitHub's tables, task lists, strikethrough and bare addresses that the assistant and the guides use.
- **Leaves out** HTML, links defined elsewhere in the text, footnotes, and code marked only by its indentation. Pictures are linked, not shown: showing one would tell another site who is reading.
- **Held to it by** `test/web/markdown.test.ts` and `test/web/markdown-drawer.test.tsx`. CommonMark's own examples are not run: what is left out would fail them on purpose.
- **Change it when** people write in it and find it strange.

### Menus, dialogs, tabs and fields — `web/src/ui.tsx`, `web/src/menu.tsx`, `web/src/choices.tsx`, `web/src/layers.ts`, `web/src/suggestions.ts`

Instead of Radix or React Aria.

- **Follows** the ARIA Authoring Practices for dialogs, menus, radio groups, tabs and combo boxes: what each key does, where the focus goes and comes back to.
- **Leaves out** touch gestures beyond tapping, and languages written from right to left.
- **Held to it by** `test/web/ui.test.tsx`, `test/web/menu.test.tsx`, `test/web/choices.test.tsx` and `test/web/layers.test.tsx`, and axe's WCAG 2.1 AA checks in both themes in the end-to-end tests. Nobody who uses a screen reader every day has reviewed it.
- **Change it when** a part has a fault we cannot fix in a day: take that part from a library, not all of them.

## Running the server

### Web push — `src/push.ts`

Instead of `web-push`.

- **Follows** RFC 8030, the encryption of RFC 8291 (`aes128gcm`, RFC 8188) and the signature of RFC 8292 (VAPID).
- **Leaves out** the older `aesgcm`, and replacing a push not yet delivered.
- **Held to it by** the example of RFC 8291, byte for byte (`test/push.test.ts`).
- **Change it when** no reason is in sight.

### Work in the background — `src/jobs.ts`

Instead of `pg-boss` or `graphile-worker`. Both want a PostgreSQL server; most installations run on the embedded one.

- **Follows** no standard: a row per job, claimed with `FOR UPDATE SKIP LOCKED`, a heartbeat, attempts.
- **Leaves out** priorities, jobs that wait for others, and being told at once of a new job: it is found at the next look.
- **Held to it by** `test/jobs.test.ts`, `test/jobs-stop.test.ts` and `test/two-processes.test.ts`.
- **Change it when** the embedded database is gone, or thousands of jobs a minute are.

### Migrations — `src/migrations.ts`

Instead of `node-pg-migrate`, for the same reason.

- **Follows** no standard: numbered files, each in a transaction, never edited once released.
- **Leaves out** going back: that is what the backup is for ([versioning.md](versioning.md#from-one-version-to-another)).
- **Held to it by** `test/migrations.test.ts`.
- **Change it when** a table grows so large that a change cannot be made while the server waits.

### Metrics — `src/metrics.ts`

Instead of `prom-client`.

- **Follows** Prometheus' text format 0.0.4: counters, gauges and histograms.
- **Leaves out** OpenMetrics, exemplars, and the measures of Node itself.
- **Held to it by** `test/retention-metrics.test.ts`.
- **Change it when** those who run it ask for OpenTelemetry.

## What has no equivalent

These are ours because they are the product: the template language of a dashboard (`src/shared/template.ts`), the frame that draws it (`web/frame/`), the connector kernel (`src/connectors/kernel.ts`), and the check of outgoing addresses (`src/outbound.ts`), which connects to the address it checked and to no other.
