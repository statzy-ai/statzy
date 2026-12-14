---
section: Plugins
upgrade: false
---
A plugin can name its contract version as major and minor (`"platform": "3.1"`), for additions such as a manifest field or a member of the render context that older plugins do not need; `window.platform.minor` says it in the frame. A plugin written for a newer minor, or major, is not loaded or installed from a gallery, and is told so before its other fields are read, so the message names the version instead of a field the server does not know yet. docs/plugins.md lists what each version added.
