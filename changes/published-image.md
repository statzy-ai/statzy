---
section: Install
upgrade: false
---
Each version has its image published for amd64 and arm64 (`ghcr.io/statzy-ai/statzy`), signed and with the proof of the commit it was built from, and `docker compose up` downloads it instead of building it. A release also carries the `compose.yaml` and the settings file that start it, so the source is not needed.
