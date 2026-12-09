---
"@podosoft/podokit": minor
---

`podo dev` reads an optional, uncommitted `.podokit/dev.local.json` whose `publicUrls` add this machine's tunnel origins to the committed `publicUrl`: the gateway routes their hosts, `CORS_ORIGIN` lists them so sign-in through the tunnel is no longer refused with `INVALID_ORIGIN`, and `PODOKIT_DEV_AUTH_URL` may name them. A project whose tunnel hostname must not be committed no longer has to edit `.podokit/dev.json`. Without the file the output is unchanged. The origins are written only to `.podokit/runtime/` and the gateway registry, never to a committed file; an unknown key is an error. New projects ignore the file in `.gitignore`, and `podo dev` warns when Git would commit it.
