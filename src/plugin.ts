/**
 * `@seekrit/varlock-plugin` — seekrit as a varlock value source.
 *
 *     # @plugin(@seekrit/varlock-plugin)
 *     # @initSeekrit(token=$SEEKRIT_TOKEN)
 *     # ---
 *     # @type=seekritServiceToken
 *     SEEKRIT_TOKEN=
 *     DATABASE_URL=seekrit()
 *
 * The environment is fetched once per load and decrypted here, in the varlock
 * process, by the bundled `@seekrit/sdk` — so this is a client in exactly the
 * sense `seekrit run` is, and the API never sees a plaintext. With no token,
 * the plugin falls back to the user's `seekrit login` session by running
 * `seekrit export`, which is the same fallback `@seekrit/sdk/vite` uses.
 *
 * The same schema also runs under `seekrit run` without varlock: the CLI reads
 * `@initSeekrit`, `seekrit()` and `seekritBulk()` natively. Keep the argument
 * spellings here in step with `apps/cli/src/env-spec.ts`.
 */
import { spawn } from "node:child_process";
import { devNull } from "node:os";
import {
  DEFAULT_API_URL,
  interpolateSecrets,
  Seekrit,
  SeekritApiError,
  SeekritCryptoError,
  SeekritReferenceError,
} from "@seekrit/sdk";
import { plugin, ResolutionError, type Resolver, SchemaError } from "varlock/plugin-lib";
import { AGENT_LOGIN_PREFIX, INIT_ARGS, type InitArg } from "./constants.js";

plugin.name = "seekrit";
plugin.standardVars = {
  initDecorator: "@initSeekrit",
  params: { token: { key: "SEEKRIT_TOKEN", dataType: "seekritServiceToken" } },
};

plugin.registerDataType({
  name: "seekritServiceToken",
  typeDescription: "A seekrit service token (skt_…) bound to one application environment",
  sensitive: true,
  internal: true,
  docs: [
    {
      description: "seekrit service tokens",
      url: "https://seekrit.dev/docs/guides/service-tokens",
    },
  ],
});

type InitResolvers = Partial<Record<InitArg, Resolver>>;

type Source =
  | { kind: "token"; token: string; apiUrl: string }
  | {
      kind: "cli";
      cliPath: string;
      apiUrl?: string;
      org?: string;
      app?: string;
      env?: string;
    };

let source: Source | undefined;
let snapshot: Promise<Record<string, string>> | undefined;

plugin.registerRootDecorator<InitResolvers>({
  name: "initSeekrit",
  description: "Connect this schema to a seekrit environment for seekrit() and seekritBulk()",
  isFunction: true,
  process(args) {
    if (args.arrArgs?.length) {
      throw new SchemaError("@initSeekrit takes named arguments only", {
        tip: "Use @initSeekrit(token=$SEEKRIT_TOKEN)",
      });
    }
    const objArgs = args.objArgs ?? {};
    const unknown = Object.keys(objArgs).filter((key) => !INIT_ARGS.includes(key as InitArg));
    if (unknown.length > 0) {
      throw new SchemaError(`@initSeekrit does not accept ${unknown.join(", ")}`, {
        tip: `Accepted arguments: ${INIT_ARGS.join(", ")}`,
      });
    }
    return objArgs as InitResolvers;
  },
  async execute(args) {
    if (source) throw new SchemaError("Define @initSeekrit once per active schema");
    const token = await optionalString(args.token, "token");
    const apiUrl = await optionalString(args.apiUrl, "apiUrl");
    if (apiUrl !== undefined && !isHttpUrl(apiUrl)) {
      throw new ResolutionError("seekrit apiUrl must be an http:// or https:// URL");
    }
    if (token) {
      source = { kind: "token", token, apiUrl: apiUrl ?? DEFAULT_API_URL };
      return;
    }
    // No token: resolve through the `seekrit` CLI and its `seekrit login`
    // session. Only reached when a value is actually requested, so a schema
    // that never calls seekrit() costs nothing.
    source = {
      kind: "cli",
      cliPath: (await optionalString(args.cliPath, "cliPath")) ?? "seekrit",
      ...(apiUrl !== undefined && { apiUrl }),
      ...optionalField("org", await optionalString(args.org, "org")),
      ...optionalField("app", await optionalString(args.app, "app")),
      ...optionalField("env", await optionalString(args.env, "env")),
    };
  },
});

async function optionalString(resolver: Resolver | undefined, name: string) {
  if (!resolver) return undefined;
  const value = await resolver.resolve();
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") {
    throw new ResolutionError(`@initSeekrit ${name} must resolve to a string`);
  }
  return value;
}

function optionalField<K extends string>(key: K, value: string | undefined) {
  return value === undefined ? {} : ({ [key]: value } as Record<K, string>);
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

/**
 * Decrypt with a service token. References (`${OTHER}`) are expanded only
 * after agent logins are lifted out, so a login file can never be spliced into
 * another value — the same order `seekrit run` uses.
 */
async function loadWithToken(token: string, apiUrl: string): Promise<Record<string, string>> {
  try {
    const raw = await new Seekrit({ token, apiUrl, interpolate: false }).resolve();
    const env = Object.fromEntries(
      Object.entries(raw).filter(([, value]) => !value.startsWith(AGENT_LOGIN_PREFIX)),
    );
    return interpolateSecrets(env).values;
  } catch (err) {
    // An API error body can carry arbitrary server text, and nothing here may
    // echo credential material. Report the class of failure only.
    if (err instanceof SeekritApiError) {
      throw new ResolutionError(`seekrit returned HTTP ${err.status}`, {
        tip:
          err.status === 401 || err.status === 403
            ? "Check that SEEKRIT_TOKEN is a current service token for this environment"
            : undefined,
      });
    }
    if (err instanceof SeekritCryptoError || err instanceof SeekritReferenceError) {
      throw new ResolutionError(`Could not decrypt the seekrit environment (${err.code})`);
    }
    throw new ResolutionError(
      "Could not load the seekrit environment. Check the API URL and connectivity.",
    );
  }
}

/**
 * Resolve through the `seekrit` CLI, which can use a `seekrit login` session
 * (a port of `loadFromCli` in `@seekrit/sdk/vite`). stdin and stderr are
 * inherited so a session can prompt for its passphrase, and so the CLI's own
 * diagnosis reaches the terminal instead of a guess from here.
 *
 * `--env-file <devNull>` is deliberate. `seekrit export` overlays `.env` by
 * default and reads `.env.schema` when one is present — but in a varlock
 * project varlock loads those files itself, and a `KEY=` line there means
 * "declared, no value", which the CLI's plain overlay would read as an empty
 * string and hand back as if seekrit held it. Naming an empty file switches
 * both off, and works on every CLI version that has `export`.
 */
async function loadWithCli(src: Extract<Source, { kind: "cli" }>) {
  const args = ["export", "--format", "json", "--env-file", devNull];
  if (src.org) args.push("--org", src.org);
  if (src.app) args.push("--app", src.app);
  if (src.env) args.push("--env", src.env);
  const env = src.apiUrl ? { ...process.env, SEEKRIT_API_URL: src.apiUrl } : process.env;

  const stdout = await new Promise<string>((resolve, reject) => {
    const child = spawn(src.cliPath, args, { stdio: ["inherit", "pipe", "inherit"], env });
    let out = "";
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      out += chunk;
    });
    child.on("error", (error: NodeJS.ErrnoException) => {
      reject(
        new ResolutionError(
          error.code === "ENOENT"
            ? `No seekrit service token, and the \`${src.cliPath}\` CLI is not on PATH`
            : `\`${src.cliPath} export\` failed to start`,
          {
            tip: "Set SEEKRIT_TOKEN, or install the CLI (npm i -g @seekrit/cli) and run `seekrit login`",
          },
        ),
      );
    });
    child.on("close", (code) => {
      if (code === 0) resolve(out);
      else reject(new ResolutionError(`\`${src.cliPath} export\` exited with code ${code}`));
    });
  });

  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    throw new ResolutionError(`\`${src.cliPath} export --format json\` did not print JSON`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ResolutionError(`\`${src.cliPath} export --format json\` did not print an object`);
  }
  return parsed as Record<string, string>;
}

function readValues(): Promise<Record<string, string>> {
  if (!source) {
    throw new SchemaError("seekrit() needs @initSeekrit in the schema header", {
      tip: "Add # @initSeekrit(token=$SEEKRIT_TOKEN) above the # --- divider",
    });
  }
  if (!snapshot) {
    const src = source;
    snapshot = src.kind === "token" ? loadWithToken(src.token, src.apiUrl) : loadWithCli(src);
    // A failed load is retried on the next lookup rather than cached.
    snapshot.catch(() => {
      snapshot = undefined;
    });
  }
  return snapshot;
}

plugin.registerResolverFunction<{ name?: Resolver; itemKey?: string }>({
  name: "seekrit",
  label: "Read a seekrit secret",
  impliesSensitive: true,
  argsSchema: { type: "array", arrayMaxLength: 1 },
  process() {
    const name = this.arrArgs?.[0];
    // Like the other provider plugins, the secret name defaults to the key of
    // the config item the call sits on.
    const itemKey = (this as unknown as { parent?: { key?: unknown } }).parent?.key;
    if (!name && typeof itemKey !== "string") {
      throw new SchemaError("seekrit() needs a secret name when it is not an item's value", {
        tip: 'Use seekrit("SECRET_NAME")',
      });
    }
    return { name, itemKey: typeof itemKey === "string" ? itemKey : undefined };
  },
  async resolve({ name, itemKey }) {
    const key = name ? await name.resolve() : itemKey;
    if (typeof key !== "string" || !key) {
      throw new ResolutionError("seekrit() needs a secret name");
    }
    const values = await readValues();
    if (!Object.hasOwn(values, key)) {
      throw new ResolutionError(`No secret named ${key} in this seekrit environment`);
    }
    return values[key];
  },
});

plugin.registerResolverFunction({
  name: "seekritBulk",
  label: "Load every secret in a seekrit environment",
  impliesSensitive: true,
  argsSchema: { type: "array", arrayMaxLength: 0 },
  async resolve() {
    return JSON.stringify(await readValues());
  },
});
