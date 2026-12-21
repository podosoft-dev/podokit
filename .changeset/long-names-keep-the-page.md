---
"@podosoft/podokit": patch
---

Wide content no longer makes a whole admin page scroll sideways. The page area beside the sidebar was never narrower than its content, so a long page name in the breadcrumb or a wide table widened the page: by 9 px on the organizations page at 1280 px, and by 256 px at 820 px with a page name of one long word. The title of a dialog that is kept on one line is cut instead of widening the dialog, and on the Application tab of the settings a feature name without spaces breaks inside its card instead of pushing its switch out. The rules are in managed files, the first two in `app.css`.
