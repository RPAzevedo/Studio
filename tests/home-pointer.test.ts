import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { initHome } from "../src/cli/init.ts";
import { requireHome } from "../src/cli/require-home.ts";
import { shellQuote } from "../src/cli/shell-quote.ts";
import { pointerFilePath } from "../src/config/home.ts";
import { tmp } from "./helpers.ts";

const setup = () => {
  const env = { XDG_CONFIG_HOME: tmp() };
  const main = join(tmp(), "Main");
  initHome(main, { env, git: false });
  return { env, main, pointer: pointerFilePath(env), demo: join(tmp(), "Demo") };
};

describe("init and the pointer file", () => {
  it("leaves a pointer to another working data home alone", () => {
    const { env, main, pointer, demo } = setup();
    const result = initHome(demo, { env, git: false });
    expect(result.pointerKept).toBe(main);
    expect(result.pointerFile).toBeUndefined();
    expect(readFileSync(pointer, "utf8").trim()).toBe(main);
  });

  it("does not repoint on a --force repair", () => {
    const { env, main, pointer, demo } = setup();
    initHome(demo, { env, git: false, pointer: false });
    expect(initHome(demo, { env, git: false, force: true }).pointerKept).toBe(main);
    expect(readFileSync(pointer, "utf8").trim()).toBe(main);
  });

  it("repoints with repoint", () => {
    const { env, pointer, demo } = setup();
    expect(initHome(demo, { env, git: false, repoint: true }).pointerFile).toBe(pointer);
    expect(readFileSync(pointer, "utf8").trim()).toBe(demo);
  });

  it("replaces a pointer to a folder that is not a data home", () => {
    const { env, pointer, demo } = setup();
    writeFileSync(pointer, `${join(tmp(), "gone")}\n`);
    expect(initHome(demo, { env, git: false }).pointerFile).toBe(pointer);
    expect(readFileSync(pointer, "utf8").trim()).toBe(demo);
  });

  it("replaces a pointer to a home whose studio.yaml is malformed", () => {
    const { env, main, pointer, demo } = setup();
    writeFileSync(join(main, "studio.yaml"), "schema_version: [unclosed\n");
    expect(initHome(demo, { env, git: false }).pointerFile).toBe(pointer);
    expect(readFileSync(pointer, "utf8").trim()).toBe(demo);
  });
});

describe("requireHome", () => {
  it("returns a valid data home", () => {
    const { main } = setup();
    expect(requireHome({ path: main, source: "pointer" })).toBe(main);
  });

  it("names the pointer file when that is where a bad path came from", () => {
    const { env, pointer } = setup();
    const path = join(tmp(), "gone");
    expect(() => requireHome({ path, source: "pointer" }, env)).toThrow(pointer);
    expect(() => requireHome({ path, source: "env" }, env)).toThrow(/STUDIO_HOME/);
    expect(() => requireHome({ path, source: "default" }, env)).toThrow(`Run: studio init ${path}`);
  });
});

describe("requireHome on a folder that exists", () => {
  it("points at a malformed studio.yaml instead of throwing a YAML error or blaming the pointer", () => {
    const { env, main, pointer } = setup();
    writeFileSync(join(main, "studio.yaml"), "schema_version: [unclosed\n");
    const err = (() => {
      try {
        requireHome({ path: main, source: "pointer" }, env);
      } catch (e) {
        return (e as Error).message;
      }
    })();
    expect(err).toContain(join(main, "studio.yaml"));
    expect(err).toContain("Fix it");
    expect(err).not.toContain(pointer);
  });

  it("suggests init --force when studio.yaml is missing", () => {
    const { env, main } = setup();
    rmSync(join(main, "studio.yaml"));
    expect(() => requireHome({ path: main, source: "env" }, env)).toThrow(`studio init --force ${main}`);
    expect(() => requireHome({ path: main, source: "pointer" }, env)).toThrow(`studio init --force ${main}`);
  });
});

describe("shellQuote", () => {
  it("leaves plain paths alone and quotes the rest", () => {
    expect(shellQuote("/Users/me/Data/Studio")).toBe("/Users/me/Data/Studio");
    expect(shellQuote("/tmp/Demo Home")).toBe("'/tmp/Demo Home'");
    expect(shellQuote("/tmp/it's")).toBe("'/tmp/it'\\''s'");
  });

  it("quotes the path in the init hint", () => {
    const path = join(tmp(), "Demo Home");
    expect(() => requireHome({ path, source: "default" })).toThrow(`Run: studio init '${path}'`);
  });
});
