---
"@podosoft/podokit": patch
---

On a touch screen (`pointer: coarse`) every item of a dropdown menu, such as the language and theme menus, is at least 44 px high. It was 28 px. For a mouse nothing changes. The rule is in the managed `app.css`, beside the one for select items, so `podo update` brings it to an existing app and the owned `ui/` components stay as they are.
