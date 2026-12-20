import { cpSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseDocument } from "yaml";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config/load.ts";
import { createApp } from "../src/server/app.tsx";
import { verifyCommandFor } from "../src/services/conflicts.ts";
import { listSkills } from "../src/services/skills.ts";
import { listTasks, resolvePromptTemplate, verifyCommands } from "../src/services/tasks.ts";
import { LOCAL, newHome, tmp, watch } from "./helpers.ts";

const get = async (home: string, path: string) => {
  const res = await createApp({ config: loadConfig(home, {}), home, secrets: {} }).request(path, { headers: LOCAL });
  expect(res.status).toBe(200);
  return res.text();
};

/** Sets a value in config/pr-review.yaml. */
const setReview = (home: string, path: (string | number)[], value: unknown) => {
  const file = join(home, "config", "pr-review.yaml");
  const doc = parseDocument(readFileSync(file, "utf8"));
  doc.setIn(path, value);
  writeFileSync(file, doc.toString());
};

/** Sets skills for one watched repo in config/pr-review.yaml. */
const setRepoSkills = (home: string, index: number, skills: string[]) => setReview(home, ["repos", index, "skills"], skills);

describe("tasks page", () => {
  it("lists each task with its prompt, tools and skills", async () => {
    const home = newHome();
    const html = await get(home, "/tasks");
    expect(html).toContain("Resolve with Claude");
    expect(html).toContain("PR review");
    expect(html).toContain("planned: roadmap phase 4");
    expect(html).toContain("Studio continues the rebase itself");
    expect(html).toContain("&lt;owner/name&gt;");
    expect(html).toContain("Bash(git add:*)");
    expect(html).toContain('href="/skills#skill-code-review-core"');
    expect(html).toContain("General pull request review covering correctness");
    expect(html).toContain("Focus on correctness, security and missing tests.");
  });

  it("shows the prompt Claude actually gets", () => {
    const prompt = resolvePromptTemplate();
    expect(prompt).toContain("A rebase of the PR branch `<pr-branch>` onto `origin/<base>`");
    expect(prompt).toContain("<filled in by Studio: the files with conflicts>");
  });

  it("lists each repo's verify_command and says when it comes from the defaults", async () => {
    const home = newHome();
    watch(home, ["owner/app", "owner/lib"]);
    expect(verifyCommands(loadConfig(home, {}))).toEqual(["defaults: not set", "owner/app: not set", "owner/lib: not set"]);
    setReview(home, ["repos", 0, "resolve_conflicts"], { verify_command: "pnpm test" });
    expect(verifyCommands(loadConfig(home, {}))).toEqual(["defaults: not set", "owner/app: pnpm test", "owner/lib: not set"]);
    setReview(home, ["defaults", "resolve_conflicts"], { verify_command: "make check" });
    expect(verifyCommands(loadConfig(home, {}))).toEqual(["defaults: make check", "owner/app: pnpm test", "owner/lib: make check (from defaults)"]);
    expect(await get(home, "/tasks")).toContain("<li>owner/lib: make check (from defaults)</li>");
    // "" turns off the defaults' command for one repo; resolve runs then skip verification.
    setReview(home, ["repos", 1, "resolve_conflicts"], { verify_command: "" });
    const config = loadConfig(home, {});
    expect(verifyCommandFor(config, "owner/lib")).toBeUndefined();
    expect(verifyCommandFor(config, "owner/app")).toBe("pnpm test");
    expect(verifyCommands(config)).toEqual(["defaults: make check", "owner/app: pnpm test", "owner/lib: not set"]);
  });

  it("flags a skill the config names but the data home lacks", async () => {
    const home = newHome();
    watch(home, ["owner/app"]);
    setRepoSkills(home, 0, ["security-deep"]);
    const review = listTasks(loadConfig(home, {}), home).find((t) => t.id === "pr-review");
    expect(review?.skills.map((s) => [s.id, s.skill !== undefined])).toEqual([["code-review-core", true], ["security-deep", false]]);
    expect(await get(home, "/tasks")).toContain("missing: no <code>skills/security-deep/SKILL.md</code>");
  });

  it("flags a skill that exists but can't be used", async () => {
    const home = newHome();
    mkdirSync(join(home, "skills", "empty"));
    watch(home, ["owner/app"]);
    setRepoSkills(home, 0, ["empty"]);
    const html = await get(home, "/tasks");
    expect(html).toMatch(/<li class="skill-missing"><a href="\/skills#skill-empty">empty<\/a> · can(&#39;|')t be used: No SKILL.md in this folder<\/li>/);
  });

  it("labels an unset model for each task's runtime", () => {
    const home = newHome();
    const config = loadConfig(home, {});
    const model = (id: string, c = config) => listTasks(c, home).find((t) => t.id === id)?.settings.find((s) => s.label === "Model")?.value;
    expect(model("pr-review")).toBe("default (claude-sonnet-5-5)");
    const unset = { ...config, "pr-review": { ...config["pr-review"], defaults: { ...config["pr-review"].defaults, model: undefined } }, claude: { ...config.claude, models: {} } };
    expect(model("pr-review", unset)).toBe("not set");
    expect(model("resolve-conflicts", unset)).toBe("Claude Code's own default");
  });
});

describe("skills page", () => {
  it("shows each skill with its description, text and users", async () => {
    const home = newHome();
    watch(home, ["owner/app"]);
    const html = await get(home, "/skills");
    expect(html).toContain('id="skill-code-review-core"');
    expect(html).toContain("General pull request review covering correctness");
    expect(html).toContain("Review the pull request as a careful senior engineer");
    expect(html).toContain("Used by: defaults, owner/app");
  });

  it("lists a broken skill under its folder name with the problem", async () => {
    const home = newHome();
    mkdirSync(join(home, "skills", "notes"));
    writeFileSync(join(home, "skills", "notes", "SKILL.md"), "# Just notes\n");
    mkdirSync(join(home, "skills", "empty"));
    const skills = listSkills(home);
    expect(skills.map((s) => s.id)).toEqual(["code-review-core", "empty", "notes"]);
    expect(skills[1]?.problem).toBe("No SKILL.md in this folder");
    expect(skills[2]?.problem).toMatch(/no frontmatter/);
    const html = await get(home, "/skills");
    expect(html).toContain('id="skill-notes"');
    expect(html).toContain("Not used by any repo");
  });

  it("follows symlinked skill folders and lists broken links", async () => {
    const home = newHome();
    const shared = join(tmp(), "shared");
    cpSync(join(home, "skills", "code-review-core"), shared, { recursive: true });
    writeFileSync(join(shared, "SKILL.md"), "---\nname: shared\ndescription: Shared from another checkout.\n---\n\nBody.\n");
    symlinkSync(shared, join(home, "skills", "shared"));
    symlinkSync(join(tmp(), "gone"), join(home, "skills", "dangling"));
    writeFileSync(join(home, "skills", "README.md"), "not a skill\n");
    const skills = listSkills(home);
    expect(skills.map((s) => [s.id, s.problem])).toEqual([
      ["code-review-core", undefined],
      ["dangling", "This is a symlink to something that doesn't exist"],
      ["shared", undefined],
    ]);
    watch(home, ["owner/app"]);
    setRepoSkills(home, 0, ["shared"]);
    const review = listTasks(loadConfig(home, {}), home).find((t) => t.id === "pr-review");
    expect(review?.skills.find((s) => s.id === "shared")?.skill?.description).toBe("Shared from another checkout.");
  });

  it("explains how to add a skill when there are none", async () => {
    const home = newHome();
    rmSync(join(home, "skills"), { recursive: true });
    expect(listSkills(home)).toEqual([]);
    expect(await get(home, "/skills")).toContain("No skills yet");
    expect(listSkills(tmp())).toEqual([]);
  });
});
