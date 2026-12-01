---
"@podosoft/podokit": patch
---

Bound the Compose gateway's shutdown to one second (`grace_period 1s`). Caddy waits for every open connection when it stops, and an event stream or WebSocket never finishes, so a deploy that replaced the gateway kept its port closed until Docker killed the old one after 10 seconds. A request in flight still gets a second to finish; open streams are closed and their clients reconnect.
