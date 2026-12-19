---
"@podosoft/podokit": patch
---

The account spec for API keys finds the organization cell by `data-testid="api-key-organization-cell"` and its `data-organization` attribute (`any` for a key that is not limited, else the organization id), not by the text "Any". An app that renames that string in its catalogue passes the spec, and a key row without the cell still fails it. The account page is managed: `podo update` brings this to an existing app.
