/**
 * Plain constants, kept apart from `plugin.ts` because that module touches
 * `varlock/plugin-lib`'s `plugin` at import time, which throws anywhere but
 * inside varlock's plugin loader — so tests could not import it.
 */

/**
 * A managed agent login is a file with a rotating refresh token in it, not a
 * variable. seekrit stores it alongside secrets; every seekrit reader lifts it
 * out before anything can inject or interpolate it, and so does this one.
 * Pinned to `@seekrit/core`'s `isAgentLoginValue` by `test/plugin.test.ts`.
 */
export const AGENT_LOGIN_PREFIX = '{"kind":"seekrit.agent-login/';

/**
 * The `@initSeekrit(...)` arguments. `apps/cli/src/env-spec.ts` reads the same
 * decorator when `seekrit run` evaluates a schema without varlock, and
 * `test/plugin.test.ts` pins the two lists together.
 */
export const INIT_ARGS = ["token", "apiUrl", "org", "app", "env", "cliPath"] as const;
export type InitArg = (typeof INIT_ARGS)[number];
