---
"@podosoft/podokit": patch
---

Keep the Compose gateway's passive health check as short as its upstream refresh (`fail_duration 1s`, was 10s). Caddy counts any failed round trip against a container, not only a failed dial, and a request with a body whose first attempt failed is retried with an already closed body, so the healthy container was marked down too. While an event stream or WebSocket was open Caddy kept that mark, and with one web container every request then waited 5 seconds and failed with `503 no upstreams available` for up to 10 seconds. Redeploy with this version to regenerate the gateway.
