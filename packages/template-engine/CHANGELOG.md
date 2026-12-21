# @podosoft/podokit-template-engine

## 0.4.3

### Patch Changes

- [#380](https://github.com/podosoft-dev/podokit/pull/380) [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9) Thanks [@korone00](https://github.com/korone00)! - `podo remove` gives `.env.example` and `AGENTS.md` back exactly as they were before `podo add`, with your own text around the module's. It left a blank line in each of them for every module. `podo add` also no longer adds a final newline to an `.env.example` that had none.

## 0.4.2

### Patch Changes

- [#129](https://github.com/podosoft-dev/podokit/pull/129) [`7698c8a`](https://github.com/podosoft-dev/podokit/commit/7698c8a803908b9cf7efd093e0d8bf78e0d6db9a) Thanks [@korone00](https://github.com/korone00)! - Add an external analytics module with provider-neutral events, GA4 collection
  and aggregate reports, advanced consent mode, encrypted administrator
  configuration, and a managed site-runtime injection point.

  Publish and install the external analytics package in the faithful generated-app
  Outer path so its package contents, injections, migrations, and shipped tests
  participate in release-gate validation.

  Make `podo remove` fully reverse multi-line module injections and discard
  module-owned globs when no preserved edited file or other module still needs
  them. Treat the project manifest as authoritative when resolving already
  installed dependencies so adding an external module cannot re-overlay a
  customized required module.
