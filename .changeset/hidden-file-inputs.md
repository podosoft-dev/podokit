---
"@podosoft/podokit": patch
"@podosoft/podokit-module-blog": patch
---

Stop the account page from scrolling sideways. The profile image picker is a visually hidden file input opened by the *Upload image* button, but shadcn's file `Input` adds `w-full`, which outweighs `sr-only`, so the absolutely positioned input was as wide as the viewport and pushed the page width past the screen (592px of sideways scroll at 1440px). It is now a plain `<input type="file" class="sr-only">`: still focusable and labelled, and opened by the same button. The blog editor's image and cover pickers had the same markup and get the same fix. Run `podo update` to receive both.
