# @seekrit/varlock-plugin

Load secrets from [seekrit](https://seekrit.dev) into a
[varlock](https://varlock.dev) `.env.schema`. Values are decrypted on your
machine: the seekrit API only ever sends ciphertext.

```bash
npm install --save-dev varlock @seekrit/varlock-plugin
```

```ini
# @plugin(@seekrit/varlock-plugin)
# @initSeekrit(token=$SEEKRIT_TOKEN, app=storefront, env=$APP_ENV)
# @currentEnv=$APP_ENV
# ---

# @type=seekritServiceToken @optional
SEEKRIT_TOKEN=

# @type=enum(development, production)
APP_ENV=development

DATABASE_URL=seekrit()
PAYMENTS_KEY=seekrit("STRIPE_SECRET_KEY")
```

```bash
npx varlock run -- npm start
```

With a [service token](https://seekrit.dev/docs/guides/service-tokens) in
`SEEKRIT_TOKEN` the plugin reads the environment the token is bound to. Without
one, it uses your `seekrit login` session through the
[seekrit CLI](https://www.npmjs.com/package/@seekrit/cli), for the `app` and
`env` named in `@initSeekrit`.

| | |
| --- | --- |
| `@initSeekrit(...)` | Once per schema: `token`, `apiUrl`, and for a login session `app`, `env`, `org`, `cliPath`. |
| `seekrit()` / `seekrit("NAME")` | One secret, by the item's own name or another. |
| `@setValuesBulk(seekritBulk())` | Fill every declared key the environment has. |
| `seekritServiceToken` | Type for the token item: sensitive, never injected. |

With the standalone varlock binary, pin an exact version so varlock can fetch
the package, and pre-install it on CI:

<!-- x-release-please-start-version -->

```ini
# @plugin(@seekrit/varlock-plugin@0.2.1)
```

```bash
varlock install-plugin @seekrit/varlock-plugin@0.2.1
```

<!-- x-release-please-end -->

The same `.env.schema` also runs without varlock: `seekrit run -- npm start`
reads it directly. `seekrit migrate varlock` moves values from 1Password,
Doppler, `exec()` or `.env.local` into seekrit and rewrites the schema to match.
Both are described in the guide:
[Coming from varlock](https://seekrit.dev/docs/guides/varlock).

## License

MIT
