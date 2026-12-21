---
"@podosoft/podokit": minor
---

An application can tell `cn()` about its own text sizes without editing the managed `utils.ts`: add the name of a `--text-huge` to `APP_TEXT_SIZES` in the new file `apps/web/src/lib/cn.extensions.ts`, which is yours. Without it `cn("text-muted-foreground", "text-huge")` takes the size for a colour and drops the real one. `utils.test.ts` fails when a size of `app.extensions.css` is missing there. `podo update` creates the file in an existing app.
