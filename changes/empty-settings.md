---
section: Install
upgrade: false
---
A setting left empty (`LOCALE=`, `TIMEZONE=`, `CURRENCY=`, `HOST=`, `DATA_DIR=`…) counts as unset: some of them stopped the server from starting. With Docker Compose, `LOCALE` is no longer `en-US` unless `deploy/.env` says so: people who have not chosen a language see the web app in their browser's, from the sign-in page on. To keep one language for everybody, set `LOCALE`.
