---
"@podosoft/podokit": minor
---

`podo remove` no longer takes a package or script of yours out of `package.json` because the module declares it too. It keeps one that you had before you added the module, one whose version you changed, and one that a file or a script of yours names, and lists each with the reason. Before, removing `mailer` took `nodemailer` away from an app that sends mail of its own. A line of `.env.example` that you had before the module stays as well.

`podo add` records what you had before in `.podokit/manifest.json`. For a module that an earlier version added nobody knows, so its packages stay when you have edited that `package.json`, and `podo remove` says so; take them out with `bun remove` if nothing needs them.
