---
"@podosoft/podokit": patch
---

Write the admin dashboard's Korean labels in plain Korean. Words that were joined with a middle dot (`이메일·비밀번호`, `보안·정책`, `수행자·대상` and three more) now use commas, `과` or `또는`, and the phone number setting no longer says `실발송` or `프로바이더`. A repository test keeps the Korean catalogs and notification strings free of middle-dot joins and of words that have plainer replacements. Run `podo update` to receive the new wording.
