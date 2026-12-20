import { serve } from "@hono/node-server";
import { Command } from "commander";
import { stringify } from "yaml";
import { resolveHome } from "../config/home.ts";
import { ConfigError, loadConfig } from "../config/load.ts";
import { loadSecrets } from "../config/secrets.ts";
import { createApp } from "../server/app.tsx";
import { formatChecks, runDoctor } from "./doctor.ts";
import { initHome } from "./init.ts";
import { requireHome } from "./require-home.ts";
import { shellQuote } from "./shell-quote.ts";

const program = new Command()
  .name("studio")
  .description("Local, Markdown-backed workbench that reviews PRs with Claude")
  .option("--home <path>", "data home (overrides STUDIO_HOME and the pointer file)");

const homeFlag = () => program.opts<{ home?: string }>().home;

program
  .command("init")
  .argument("[path]", "where to create the data home (default: ~/Data/Studio)")
  .description("create a data home from the built-in template")
  .option("--force", "add missing files to an existing folder")
  .option("--no-pointer", "do not write ~/.config/studio/home")
  .option("--repoint", "point ~/.config/studio/home here even if it names another data home")
  .option("--no-git", "do not run git init in the data home")
  .action((path: string | undefined, opts: { force?: boolean; pointer: boolean; repoint?: boolean; git: boolean }) => {
    const home = resolveHome({ flag: path ?? homeFlag() }).path;
    const result = initHome(home, opts);
    const quoted = shellQuote(home);
    const plain = resolveHome(); // what commands without --home will open
    const selectedByEnv = plain.source === "env" && plain.path === home;
    console.log(`Data home ready at ${result.home}`);
    if (result.pointerFile) console.log(`Pointer file: ${result.pointerFile}`);
    if (result.pointerKept) {
      console.log(
        `Pointer file left pointing to ${result.pointerKept}, which is another data home.` +
          `\n${selectedByEnv ? "STUDIO_HOME selects this one in this shell" : `Use --home ${quoted} or STUDIO_HOME to use this one`}` +
          ", or rerun with --repoint to make it the default.",
      );
    }
    if (result.git) console.log("Initialised a git repo in the data home");
    // Plain `studio doctor` would check whatever STUDIO_HOME or the pointer names; qualify it if that isn't this home.
    const doctor = plain.path === home ? "studio doctor" : `studio --home ${quoted} doctor`;
    console.log(
      `\nNext:\n  1. Add ANTHROPIC_API_KEY to ${home}/.env (https://console.anthropic.com/settings/keys)` +
        `\n  2. For GitHub, either add GITHUB_TOKEN there or set token_from: gh in ${home}/config/connectors.yaml` +
        `\n  3. List the repos to review in ${home}/config/pr-review.yaml` +
        `\n  4. Run: ${doctor}`,
    );
  });

program
  .command("doctor")
  .description("check the data home, configuration, secrets and API access")
  .option("--offline", "skip checks that call the Claude and GitHub APIs")
  .action(async (opts: { offline?: boolean }) => {
    const checks = await runDoctor(resolveHome({ flag: homeFlag() }), opts);
    console.log(formatChecks(checks));
    if (checks.some((c) => c.status === "fail")) process.exitCode = 1;
  });

program
  .command("config")
  .description("print the merged configuration (secrets are never included)")
  .action(() => {
    const home = resolveHome({ flag: homeFlag() });
    console.log(`# data home: ${home.path} (from ${home.source})`);
    console.log(stringify(loadConfig(home.path)));
  });

program
  .command("serve")
  .description("start the web UI on localhost")
  .option("--port <port>", "port to listen on", (v) => Number.parseInt(v, 10))
  .action((opts: { port?: number }) => {
    const home = requireHome(resolveHome({ flag: homeFlag() }));
    const env = opts.port ? { ...process.env, STUDIO__APP__SERVER__PORT: String(opts.port) } : process.env;
    const config = loadConfig(home, env);
    const { host, port } = config.app.server;
    if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`Refusing to listen on ${host}; Studio is local-only.`);
    const server = serve({ fetch: createApp({ config, home, secrets: loadSecrets(home) }).fetch, hostname: host, port }, () => {
      console.log(`Studio is running at http://${host}:${port}  (data: ${home})`);
    });
    server.on("error", (err: NodeJS.ErrnoException) => {
      console.error(err.code === "EADDRINUSE" ? `Port ${port} is in use, maybe by another studio serve. Pick another with --port ${port + 1}.` : err.message);
      process.exit(1);
    });
  });

program.parseAsync().catch((err: unknown) => {
  console.error(err instanceof ConfigError || err instanceof Error ? err.message : String(err));
  process.exit(1);
});
