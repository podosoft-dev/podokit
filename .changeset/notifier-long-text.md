---
"@podosoft/podokit": minor
---

A notification longer than a channel allows now keeps its title and its links and says it was cut. Slack keeps the run link, Discord and Telegram never cut a link in the middle, and ntfy counts its limit in bytes, so Korean or emoji text stays a message. The message alone is shortened, at a whole character, and ends with "Cut short here. The rest is behind the link." (also in Korean). A text inside the limit is sent exactly as before.

`notify()` takes an optional `truncated: true` for a sender that already cut the message: every channel then adds the sentence once, and the webhook payload carries `truncated: true`. The notifier's own 4000-character limit sets it too.

`notifyOperators()` does the same for an alert it cuts to 1024 characters: Pushover and email end the message with the sentence, the default webhook's body carries `"truncated": true`, and the copy sent through the notification rules is marked `truncated`, so Slack and the other targets say so as well.

The notifier's files are managed: `podo update` brings this to an existing app.
