---
"@podosoft/podokit": patch
---

Bundle the web dependencies into the production server build only. Since 1.9.4 the managed `apps/web/vite.config.ts` also applied `ssr.noExternal` to the dev server, where Vite runs each listed package through its ESM module runner, so a CommonJS dependency used during server rendering (such as `sanitize-html`) failed with `require is not defined` and those pages answered 500 under `podo dev`. Production builds were not affected. Run `podo update` to get the fix.
