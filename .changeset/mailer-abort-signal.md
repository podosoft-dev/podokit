---
"@podosoft/podokit": patch
---

Let callers cancel `sendMail`. `sendMail(mail, { signal })` never hands the message to the transport after the signal aborts and rejects with the signal's reason as soon as it does, including while the SMTP settings load or the server has not answered. nodemailer's SMTP transport cannot cancel a connection it has already opened, so such a send is abandoned and ends at nodemailer's own timeouts. Existing `sendMail(mail)` calls are unchanged.
