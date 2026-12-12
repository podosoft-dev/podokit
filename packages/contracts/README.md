# @podosoft/podokit-contracts

Shared contracts for PodoKit apps — the pieces the Elysia backend and the
SvelteKit frontend must agree on, in one place so they cannot drift:

- `Capabilities` — feature flags and public authentication policy values, including
  the two-factor enrolment requirement and the optional session idle timeout,
  reported at `GET /account/capabilities`.
- `ErrorEnvelope` / `ErrorBody` — the standard non-2xx response shape.
- `AppException` — backend exception carrying a stable `code`, a status, and
  optional `details` that the error envelope returns as `error.details`.
- `SIGNUP_APPROVAL_REQUIRED` — the stable pending-registration error code.
- `PUBLIC_SIGNUP_DISABLED` — the stable closed-registration error code.
- `PROFILE_IMAGE_POLICY` / `ProfileImageResponse` — the shared profile-image
  limits and upload/remove response.
- `PROFILE_IMAGE_*` — stable profile-image validation and lookup error codes.
- `API_KEY_PREFIX` / `API_KEY_TIERS` / `ApiKeyTier` — personal API keys: the
  `pdk_` prefix and the `read`, `write`, and `admin` access tiers.
- `ApiKeyScope` / `ApiKeyView` / `CreatedApiKey` — a scope an app registers, and a
  key as `GET /account/api-keys` and `POST /account/api-keys` return it.
- `API_KEY_FORBIDDEN` / `API_KEY_INVALID` / `ApiKeyForbiddenReason` — the stable
  refusal codes of key-authenticated requests and the reasons in `error.details`.

Pure types and small classes, zero runtime dependencies.

## Install

```sh
npm install @podosoft/podokit-contracts
```

## Usage

```ts
import { AppException, type Capabilities, type ErrorEnvelope } from "@podosoft/podokit-contracts";

// backend: throw with a stable, language-independent code
throw new AppException("EMAIL_TAKEN", "That email is already registered", 409);
// with details the client can show, returned as error.details
throw new AppException("SIGNUP_INVALID", "Invalid sign-up", 422, { fields: ["email"] });

// frontend: branch on error.code, not the message
```

Most apps get these through the generated code and `@podosoft/podokit-api-client`
rather than importing this package directly.

## License

Apache-2.0
