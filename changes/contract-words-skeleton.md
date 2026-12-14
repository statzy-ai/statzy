---
section: Plugins
upgrade: false
---
Contract 3.2: a component's definition can carry its own words in each language (`messages`, which `ctx.t` reads before the platform's) and its shape while its data is on the way (`skeleton`). `ctx.language` gives the viewer's language, and `platform.addStyle(css)` adds a plugin's style sheet. The core components now bring their own words, shapes and style sheet, so the frame keeps only its own. Maps and funnel labels, and country names on maps, follow the viewer's language instead of the region the numbers are written in.
