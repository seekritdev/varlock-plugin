import { defineConfig } from "tsdown";

/**
 * One self-contained CommonJS file, `dist/plugin.cjs`, which is what the
 * package's `./plugin` export names and the only file varlock ever loads.
 *
 * Self-contained is load-bearing. Users of varlock's standalone binary pin
 * `@plugin(@seekrit/varlock-plugin@x.y.z)`, and varlock fetches that tarball
 * from npm and runs `./plugin` straight out of its cache — with **no** `npm
 * install`, so a dependency left external is a `Cannot find module` at someone
 * else's load. `@seekrit/sdk` is therefore bundled in, together with its own
 * dependencies (`@hpke/*` and `mlkem`, for post-quantum grants), and code
 * splitting is off so there is never a second chunk to find. `onlyBundle:
 * false` says that on purpose: bundling every dependency is the requirement,
 * not an accident to be warned about.
 *
 * `varlock` is the one exception, and it must stay external: varlock
 * intercepts `require("varlock/plugin-lib")` and hands the plugin its own live
 * instance. A bundled copy would register decorators on a graph nobody reads.
 */
export default defineConfig({
  entry: ["src/plugin.ts"],
  format: "cjs",
  platform: "node",
  target: "node22",
  clean: true,
  dts: false,
  deps: {
    alwaysBundle: [/^@seekrit\//],
    neverBundle: [/^varlock(\/|$)/],
    onlyBundle: false,
  },
  outExtensions: () => ({ js: ".cjs" }),
  outputOptions: { codeSplitting: false },
});
