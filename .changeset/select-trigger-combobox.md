---
"@podosoft/podokit": patch
---

Raise the generated web app's `bits-ui` floor to `^2.20.0`. From that release a select trigger is announced as a combobox; before it, as a plain button, so the delivery log's Status filter was not recognised as a select by assistive technology, and the notifier spec failed in an app that had locked `bits-ui` 2.19.0. After `podo update`, run `bun install` to move the lockfile to a release in the new range.
