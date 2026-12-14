---
section: Assistant
upgrade: false
---
Once a sensitive tool of an application has answered in a conversation, the tools of every other application wait for the person, as an action does: the chat shows the call with its arguments and says why it waits, and it runs only when they confirm it. Where nobody can confirm (an analysis, a viewer, a scheduled question), those tools are refused and the assistant goes on without them. The same application's tools are not held. Conversations that already read a sensitive tool are marked so on upgrade. The team's shared investigations come a page at a time (`GET /api/chat/shared` takes `before` and `limit` and returns `next`, as `GET /api/chat` does), and the analysis page's **The team's** menu shows them twenty at a time, with **Show older ones**. The code no longer keeps provider capabilities that nothing read, nor a provider layer that only chose the client.
