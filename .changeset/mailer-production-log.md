---
"@podosoft/podokit": patch
---

Stop logging undelivered mail in production. With no SMTP configured, the managed `apps/api/src/mail/mailer.ts` printed each whole message to the console, including in production, so a contact form's names, addresses and message body, and sign-in links, ended up in the server logs. In production it now logs only `[mailer] no SMTP configured; message not delivered`; development still prints the message so dev links stay grabbable. Run `podo update` to get the fix, and configure SMTP in production.
