# Localization

PodoKit applications compose UI messages from JSON catalogs. English is the
stable fallback, Korean is included, and additional BCP 47 locales can be added
without changing the message runtime.

## Layout

```text
apps/web/src/lib/i18n/
├── locales/                  # app-owned locale definitions
│   ├── en.json
│   └── ko.json
└── catalogs/
    ├── admin-dashboard/      # managed by the PodoKit module
    ├── blog/                 # managed by the installed blog module
    └── app/                  # app-owned messages and overrides
        ├── en.json
        └── ko.json
```

The runtime discovers `locales/*.json` and lazily loads
`catalogs/*/<locale>.json`. Module catalogs merge in stable name order and the
app catalog merges last. This gives each module an independently updateable
catalog while allowing intentional app-specific copy overrides.

Locale definition files contain a canonical BCP 47 code, display name, text
direction, and activation state:

```json
{
  "code": "pt-BR",
  "name": "Português (Brasil)",
  "direction": "ltr",
  "enabled": false
}
```

## Add A Locale

Run locale commands inside a generated project:

```bash
podo locale list
podo locale add pt-BR --name "Português (Brasil)"
# Translate apps/web/src/lib/i18n/catalogs/app/pt-BR.json
podo locale validate pt-BR
podo locale activate pt-BR
```

`add` never overwrites an existing definition or catalog. A new locale starts
inactive. `validate` compares the composed locale with English, reports coverage,
checks JSON value types, and requires all `{placeholder}` names to match. Partial
catalogs may be activated; missing keys use fallback messages at runtime.

A count takes ICU's plural form, so a list of one does not say "1 teams":

```json
{ "total": "{count, plural, =1 {# team} other {# teams}}" }
```

`fmt(i18n.t.teams.total, { count })` picks the text and puts the number in the place of
`#`. `=1` is for that number alone; a language with more forms names its plural
categories instead (`one`, `few`, `many`), and `other` is for the rest. `validate` takes
it for the same placeholder as `{count}`, which a language without plurals keeps using.
No other ICU form is supported.

Use `podo locale deactivate <code>` to remove a language from the switch without
deleting its translations. English cannot be deactivated.

## Fallback

The effective merge order is:

1. English
2. the configured site default
3. the selected locale

Later entries override earlier entries, so a missing selected-locale key falls
back to the site default and then English. The site default is stored in runtime
site settings and can be changed from **Admin → Settings → General → Language**.

The language a page renders in is, in order:

1. a signed-in person's preferred language (the `locale` column on the user),
2. the `locale` cookie,
3. the site default,
4. the app default (`en`).

A preference or cookie naming a locale the app has no enabled catalog for is
skipped. Server rendering rewrites the existing `<html lang>` value, so
applications may own `app.html` and choose any static default without breaking
a different selected language on reload; a client navigation that changes the
language (the switch, the first page after signing in) updates it in the browser.

People choose their language under **Account → Profile → Language** (*Site
default* or one of the enabled locales); the language switch in the header also
saves it while signed in, and writes the cookie either way. Signed in, the server
moves the cookie to the preference, so the first page after any sign-in (email,
social, passkey, magic link) is already in that language, and so are pages
rendered later without a session. *Site default* stores `null` and removes the
cookie. The API is `GET /account/locale` and `PUT /account/locale` with
`{ "locale": "ko" }` or `{ "locale": null }`; it checks that the value is a
language tag, and the web app offers only its own locales. The same preference
picks the language of notifications sent to the person (see the `notifier` module).

An application that owns its account page keeps the choice by rendering
`<AccountLanguage value={data.user.locale} />` from
`#lib/components/account-language.svelte`; one that owns its own language switch
calls `PUT /account/locale` while signed in before writing the cookie with
`writeLocaleCookie()` from `#lib/i18n/locale-cookie.js`.

This message fallback is independent from localized application records. Content
such as articles, FAQs, or collection entries needs locale-aware persistence,
draft/publication state, and an application-owned record fallback policy.

## Loading Messages

The root `+layout.ts` resolves messages with `loadMessages()` from
`#lib/i18n/messages.js`. It runs on the server for the first render and in the
browser afterwards, so the catalogs are not serialized into the page or resent
in `__data.json` on client navigation. The root `+layout.server.ts` returns only
`locale` and `site`, which `+layout.ts` uses to pick the catalogs. The language
switch re-runs both loads.

A production build merges each locale pair once and returns the same object to
every caller, so treat the messages as read-only. Applications created before
this layout may still return `messages` from `+layout.server.ts`; remove it there
once `+layout.ts` exists to stop resending the catalogs.

## Development Reloading

Vite tracks existing JSON catalogs as module dependencies. Saving an existing
catalog in development updates the UI through HMR without restarting the web
container. Development merges the catalogs on every load, so an edit is never
hidden behind the production cache. Adding a new definition or catalog changes the glob membership and
may cause an automatic full-page reload. Keep the whole `apps/web/src` directory
mounted or synchronized in the development compose configuration.

The generated `$podokit-add-locale` skill guides coding agents through addition,
validation, activation, fallback testing, and HMR verification.

## Application-Owned Responsibilities

PodoKit supplies catalogs, locale selection primitives, and the administrator
site-default setting. A consuming application owns its public URL strategy,
canonical and alternate links, localized sitemap entries, and dynamic-content
translation schema. This keeps framework localization reusable without imposing
one SEO or publishing policy on every product.
