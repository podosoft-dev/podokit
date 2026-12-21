---
"@podosoft/podokit": minor
---

`podo` stops at an option it does not know, before it writes anything: `Unknown option "--cache" for podo create. ...`, with the nearest one it has, the ones the command takes, and exit code 1. It ignored such an option before, so `podo create app --cache memory` made an app without that cache, and `podo add auth --dir ../app` changed the current folder. An option of another command, such as `podo doctor --apply`, and an option without its value stop as well. For a provider or a module the message of `create` names the command that sets it after the creation.

If a script of yours passes an option that never had an effect, remove it. What follows `podo dev <action>` still goes to Docker Compose as it is, so `podo dev logs --tail 50 api` works as before. `podo --version` prints the version of the CLI.
