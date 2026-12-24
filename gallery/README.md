# The project's plugin gallery

`index.json` lists plugins installation admins can install from **Administration › Plugins** (or `pnpm run cli plugin install <name>`). Each entry points to a zip in this folder, with its fingerprint; `src/` holds each plugin's files, so what is installed can be read here.

## Adding a plugin

1. Put its folder in `src/<name>`: `plugin.json`, its code, `sample-data.json`, a `README.md`.
2. Check it: `pnpm run cli plugin check gallery/src/<name>` (it draws every example, loads its server code and tries its formats).
3. Pack it into the gallery: `pnpm run cli plugin pack gallery/src/<name> --index gallery/index.json`. That writes `<name>-<version>.zip` here and adds or replaces its entry. The same files always make the same zip.
4. Open a pull request with the three: its folder, its zip and the index. A change of the index takes its signature off, so the check "is signed with the project's key" fails until a maintainer has read the plugin and signed.

## Signing the index (maintainers)

Installations refuse an index that is not signed with the project's key. Once the plugin is reviewed, on the branch of the pull request:

```bash
pnpm run cli plugin sign gallery/index.json --key <the project's private key>
```

The private key stays on the machine of whoever signs: never in the repository, nor in a secret of the pipeline, or being able to change the repository would be enough to sign. Its public half is `PROJECT_GALLERY_KEYS` in `src/gallery-signature.ts`. To replace it, add the new one there, keep signing with the old one until the installations that matter run a version that knows both, then sign with the new one and take the old one out.

## Versions

A new version is a new `version` in `plugin.json`, packed again; installations see it as an update. A plugin with server code (connectors, formats) says so in the gallery and runs only where `SERVER_PLUGINS` names it: reviewers read that code before it is listed.
