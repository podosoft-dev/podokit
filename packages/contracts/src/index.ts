/**
 * Shared PodoKit contracts. Pure types and small classes with zero runtime
 * dependencies, imported by both the Elysia backend and the SvelteKit frontend
 * so a single source defines the capability flags and the error shape.
 */

/**
 * Feature flags the backend reports at `GET /account/capabilities`. The frontend
 * gates UI on these; the backend derives them from settings. Kept in one place
 * so both sides cannot drift.
 */
export interface Capabilities {
  twoFactor: boolean;
  providers: string[];
  deleteAccount: boolean;
  auditLog: boolean;
  emailVerification: boolean;
  /** Require administrator approval before a newly registered user can sign in. */
  signupApprovalRequired: boolean;
  /** Reject passwords found in known breaches (Have I Been Pwned) on sign-up/change. */
  passwordBreachCheck: boolean;
  /** Passwordless sign-in via an emailed magic link. */
  magicLink: boolean;
  /** Passwordless sign-in via an emailed one-time code. */
  emailOtp: boolean;
  /** Sign in with a username instead of an email. */
  username: boolean;
  /** Hold several signed-in accounts in one browser and switch between them. */
  multiSession: boolean;
  /** Register and verify a phone number (SMS OTP). */
  phoneNumber: boolean;
  /** Issue and manage personal API keys. */
  apiKey: boolean;
  /** Register passkeys (WebAuthn) for passwordless sign-in. */
  passkey: boolean;
  /** Organizations: multi-tenant teams with members and invitations. */
  organization: boolean;
  /** Teams inside organizations; true only while organizations are on as well. */
  teams: boolean;
  /** Act as an OIDC identity provider (issue tokens to registered clients). */
  oidcProvider: boolean;
  /** Every signed-in user must enrol in two-factor authentication before using the app. */
  require2fa: boolean;
  /** Assignable role names (access-control). */
  roles: string[];
  /** Automatic logout after this many inactive minutes; null/absent means disabled. */
  sessionIdleTimeoutMinutes?: number | null;
  /** The application's own on/off settings (APP_FLAG_DEFAULTS in the API's app-flags.ts). */
  appFlags?: Record<string, boolean>;
}

/** Stable better-auth error code returned when a user still needs approval. */
export const SIGNUP_APPROVAL_REQUIRED = "SIGNUP_APPROVAL_REQUIRED" as const;

/** Stable better-auth error code returned when public registration is closed. */
export const PUBLIC_SIGNUP_DISABLED = "PUBLIC_SIGNUP_DISABLED" as const;

/** Shared upload limits for a user's profile image. The API enforces these
 * values and the account UI displays them before a file is selected. */
export const PROFILE_IMAGE_POLICY = {
  maxBytes: 2 * 1024 * 1024,
  maxWidth: 2048,
  maxHeight: 2048,
  mimeTypes: ["image/png", "image/jpeg", "image/webp"],
} as const;

export type ProfileImageMimeType = (typeof PROFILE_IMAGE_POLICY.mimeTypes)[number];

/** Stable profile-image error codes used by both the API and account UI. */
export const PROFILE_IMAGE_REQUIRED = "PROFILE_IMAGE_REQUIRED" as const;
export const PROFILE_IMAGE_TYPE_INVALID = "PROFILE_IMAGE_TYPE_INVALID" as const;
export const PROFILE_IMAGE_TOO_LARGE = "PROFILE_IMAGE_TOO_LARGE" as const;
export const PROFILE_IMAGE_DIMENSIONS_INVALID = "PROFILE_IMAGE_DIMENSIONS_INVALID" as const;
export const PROFILE_IMAGE_NOT_FOUND = "PROFILE_IMAGE_NOT_FOUND" as const;

/** Response returned after uploading or removing the current user's image. */
export interface ProfileImageResponse {
  image: string | null;
}

/** The body of the standard REST error envelope. */
export interface ErrorBody {
  /** Stable, language-independent code the frontend branches on. */
  code: string;
  /** Human-readable message (not for branching). */
  message: string;
  statusCode: number;
  path: string;
  timestamp: string;
  details?: unknown;
}

/** The standard non-2xx response shape returned by the backend. */
export interface ErrorEnvelope {
  success: false;
  error: ErrorBody;
}

/**
 * Backend exception carrying a stable `code`. The global exception filter
 * renders it into an {@link ErrorEnvelope}, with `details` as `error.details`
 * when set, such as the fields a validation failed on. Pure (extends Error), so
 * it lives in contracts and both layers can reference the code space.
 */
export class AppException extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly statusCode = 400,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "AppException";
  }
}

/**
 * The prefix of every personal API key the auth module issues. A request that
 * carries a key in `X-API-Key` (or a header of the application's choosing) can
 * be told apart from other credentials by it: Better Auth session tokens and
 * signed session cookies never contain `_`.
 */
export const API_KEY_PREFIX = "pdk_" as const;

/**
 * The access tiers of a personal API key, least to most. A key has exactly one.
 * - `read`: GET, HEAD, and OPTIONS requests only.
 * - `write`: anything the user may do, except administrator routes.
 * - `admin`: administrator routes as well, while the user is an administrator.
 */
export const API_KEY_TIERS = ["read", "write", "admin"] as const;
export type ApiKeyTier = (typeof API_KEY_TIERS)[number];

/** An application-defined scope a key may carry, as `GET /account/api-key-scopes` lists it. */
export interface ApiKeyScope {
  /** Stable identifier stored on the key, for example `workflow:approve`. */
  id: string;
  /** i18n message key of the label the account page shows, for example `app.scopes.workflowApprove`. */
  labelKey: string;
  /** Only an administrator may grant it, and it applies only while the user is one. */
  adminOnly: boolean;
}

/** A personal API key as `GET /account/api-keys` lists it. The key itself is never returned again. */
export interface ApiKeyView {
  id: string;
  name: string | null;
  /** The first characters of the key, for recognising it. */
  start: string | null;
  /** null for a key issued before tiers existed; such a key authenticates nothing. */
  tier: ApiKeyTier | null;
  scopes: string[];
  /** The organization the key acts in: the creating session's active organization, or null. */
  organizationId: string | null;
  enabled: boolean;
  createdAt: string;
  expiresAt: string | null;
  lastRequest: string | null;
}

/** The response of `POST /account/api-keys`: the view plus the key, shown once. */
export interface CreatedApiKey extends ApiKeyView {
  key: string;
}

/** Stable error code: the API key does not allow this request. `details.reason` says why. */
export const API_KEY_FORBIDDEN = "API_KEY_FORBIDDEN" as const;

/** Stable error code: the presented API key is unknown, disabled, expired, or turned off. */
export const API_KEY_INVALID = "API_KEY_INVALID" as const;

/** Why a request authenticated by an API key was refused (`details.reason` of {@link API_KEY_FORBIDDEN}). */
export type ApiKeyForbiddenReason =
  /** A `read` key sent a request other than GET, HEAD, or OPTIONS. */
  | "read-only"
  /** An administrator route needs an `admin` key. */
  | "admin-tier"
  /** Keys never manage credentials or sessions: keys, passwords, email, 2FA, passkeys, sessions, impersonation. */
  | "account-management"
  /** The user is no longer a member of the key's organization. */
  | "organization"
  /** The key does not carry the scope the route needs. */
  | "scope"
  /** The user is banned or waiting for approval. */
  | "account-unavailable"
  /** Keys are created only by `POST /account/api-keys`, which sets their access. */
  | "issue-through-account";
