/**
 * The latest builds and deploys: each service's answer read, the project found
 * by the name it was called by, and a service that fails named as such.
 *
 * The services are a stub on `fetch`; nothing leaves the machine, and the
 * projects are made up.
 */

process.env["JARVIS_TIMEZONE"] = "Europe/Amsterdam";

import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { ciAnswer } from "../dist/ci/answer.js";
import { failedTask, readBuild } from "../dist/ci/azure-devops.js";
import { readPagesDeployment, readWorkerBuild } from "../dist/ci/cloudflare.js";
import { failedStep, latestWorkflowRuns } from "../dist/ci/github.js";
import { ciSources, matchProjects, readCiStatus, type CiConfig, type CiQuestion } from "../dist/ci/status.js";
import { headline } from "../dist/ci/types.js";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const NOTHING: CiConfig = { ciGithubToken: "", ciAzureOrg: "", ciAzureToken: "", ciCloudflareToken: "", ciCloudflareAccount: "" };
const ALL: CiConfig = { ciGithubToken: "g", ciAzureOrg: "org", ciAzureToken: "a", ciCloudflareToken: "c", ciCloudflareAccount: "acc" };
const ASK: CiQuestion = { project: null, source: null, branch: null, kind: null };

/** Answers by the first fragment the address holds; a number is a bare status. */
function stub(routes: Record<string, unknown>): string[] {
  const asked: string[] = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    asked.push(url);
    const hit = Object.entries(routes).find(([fragment]) => url.includes(fragment));
    const body = hit === undefined ? 404 : hit[1];
    return typeof body === "number" ? new Response("{}", { status: body }) : Response.json(body);
  }) as typeof fetch;
  return asked;
}

async function ask(config: CiConfig, question: Partial<CiQuestion>) {
  const full = { ...ASK, ...question };
  const sources = ciSources(config);
  const status = await readCiStatus(sources, full);
  const said = ciAnswer(status, full, sources.map((source) => source.id));
  return { status, said, text: said.content[0]?.text ?? "" };
}

function workflowRun(over: Record<string, unknown>): Record<string, unknown> {
  return {
    id: 1,
    name: "CI",
    path: ".github/workflows/ci.yml",
    workflow_id: 10,
    status: "completed",
    conclusion: "success",
    head_branch: "main",
    display_title: "Add a page",
    run_started_at: "2026-12-18T20:00:00Z",
    updated_at: "2026-12-18T20:03:00Z",
    ...over,
  };
}

const GITHUB = {
  "/user/repos": [{ full_name: "owner/quiz-app", default_branch: "main" }, { full_name: "owner/other", default_branch: "main" }],
  "/runs/2/jobs": { jobs: [{ name: "test", conclusion: "failure", steps: [{ name: "npm test", conclusion: "failure" }] }] },
  "/actions/runs": {
    workflow_runs: [
      workflowRun({ id: 4, workflow_id: 12, name: "Automerge", conclusion: "skipped", run_started_at: "2026-12-18T23:00:00Z" }),
      workflowRun({ id: 3, workflow_id: 13, name: "npm for a", path: "dynamic/dependabot/dependabot-updates", conclusion: "failure", run_started_at: "2026-12-18T22:00:00Z" }),
      workflowRun({ id: 2, conclusion: "failure", head_branch: "feature", run_started_at: "2026-12-18T21:00:00Z", updated_at: "2026-12-18T21:01:00Z" }),
      workflowRun({}),
    ],
  },
  "/deployments/7/statuses": [{ state: "success" }],
  "/deployments": [{ id: 7, environment: "production", ref: "main", created_at: "2026-12-18T20:04:00Z" }],
};

test("the latest run per workflow, without the skipped ones and with the default branch beside a newer branch", () => {
  const runs = latestWorkflowRuns(GITHUB["/actions/runs"], "main");
  assert.deepEqual(
    runs.map((run) => [run.name, run.kind, run.state, run.branch]),
    [
      ["Dependabot updates", "upkeep", "failed", "main"],
      ["CI", "build", "failed", "feature"],
      ["CI", "build", "passed", "main"],
    ],
  );
  assert.equal(runs[2]?.tookMs, 180_000);
  assert.deepEqual(latestWorkflowRuns(null, "main"), []);
});

test("a project is found by the name it was called by, and only the best fit counts", () => {
  const projects = ["quiz-app", "quiz-app-staging", "website"].map((name) => ({ names: [name] }));
  const names = (query: string) => matchProjects(projects, query).map((project) => project.names[0]);
  assert.deepEqual(names("Quiz App"), ["quiz-app"]);
  assert.deepEqual(names("the quiz project"), ["quiz-app", "quiz-app-staging"]);
  assert.deepEqual(names("website"), ["website"]);
  assert.deepEqual(names("nothing like it"), []);
  assert.deepEqual(names("the app"), []);
});

test("GitHub answers with the build, the deployment and where it broke, the bot last", async () => {
  stub(GITHUB);
  const { status, said, text } = await ask({ ...NOTHING, ciGithubToken: "g" }, { project: "quiz" });
  assert.deepEqual(status.runs.map((run) => run.name), ["CI", "deployment to production", "CI", "Dependabot updates"]);
  assert.match(text, /FAILED, at test \/ npm test/);
  assert.match(text, /deployment to production \(deploy, GitHub\): passed/);
  assert.equal(said.structuredContent?.facts.length, 3);
});

test("asking for deploys only leaves the builds out, and a full name reaches an unlisted repository", async () => {
  const asked = stub({ ...GITHUB, "/repos/someone/library": { default_branch: "main" } });
  const deploys = await ask({ ...NOTHING, ciGithubToken: "g" }, { project: "quiz", kind: "deploy" });
  assert.deepEqual(deploys.status.runs.map((run) => run.kind), ["deploy"]);
  const other = await ask({ ...NOTHING, ciGithubToken: "g" }, { project: "someone/library", branch: "main" });
  assert.deepEqual(other.status.found, ["library"]);
  assert.ok(asked.some((url) => url.includes("/repos/someone/library/actions/runs") && url.includes("branch=main")));
});

test("Azure DevOps answers from the listing and asks again only for a branch", async () => {
  const build = {
    id: 5,
    status: "completed",
    result: "partiallySucceeded",
    sourceBranch: "refs/heads/main",
    startTime: "2026-12-18T08:00:00Z",
    finishTime: "2026-12-18T08:10:00Z",
    triggerInfo: { "ci.message": "Change" },
  };
  const asked = stub({
    "/_apis/projects": { value: [{ name: "Shop" }] },
    "/definitions": { value: [{ id: 3, name: "shop-api", latestBuild: build }, { id: 4, name: "never-ran" }] },
    "/builds?": { value: [{ ...build, result: "succeeded", sourceBranch: "refs/heads/dev" }] },
  });
  const config = { ...NOTHING, ciAzureOrg: "org", ciAzureToken: "a" };
  const latest = await ask(config, { project: "shop api" });
  assert.deepEqual(latest.status.runs.map((run) => [run.name, run.state, run.branch, run.tookMs]), [["shop-api", "partial", "main", 600_000]]);
  assert.equal(asked.length, 2);
  const branch = await ask(config, { project: "shop api", branch: "dev" });
  assert.deepEqual(branch.status.runs.map((run) => [run.state, run.branch]), [["passed", "dev"]]);
  assert.match((await ask(config, { project: "never ran" })).text, /no recent build or deploy/);
});

test("an expired Azure DevOps token is a refusal, not an empty organisation", async () => {
  stub({ "dev.azure.com": 302 });
  const { said, text } = await ask({ ...NOTHING, ciAzureOrg: "org", ciAzureToken: "a" }, { project: "shop" });
  assert.equal((said as { isError?: boolean }).isError, true);
  assert.match(text, /Azure DevOps did not answer: it refused the token/);
});

test("the failing step and task are named, and a broken answer names none", () => {
  assert.equal(failedStep(GITHUB["/runs/2/jobs"]), "test / npm test");
  assert.equal(failedStep({}), null);
  assert.equal(
    failedTask({ records: [{ type: "Task", name: "Test", result: "failed" }, { type: "Job", name: "Linux", result: "failed" }] }),
    "Linux / Test",
  );
  assert.equal(readBuild({}, "x"), null);
});

test("a Pages deployment is done only at its last stage", () => {
  const at = { created_on: "2026-12-18T08:00:00Z", environment: "production" };
  const state = (name: string, status: string) => readPagesDeployment({ ...at, latest_stage: { name, status } })?.state;
  assert.equal(state("deploy", "success"), "passed");
  assert.equal(state("build", "success"), "running");
  assert.equal(state("build", "failure"), "failed");
  assert.equal(readPagesDeployment({ ...at, is_skipped: true }), null);
});

test("a Worker says when its failed builds cannot be seen", async () => {
  const routes = {
    "/pages/projects": { result: [] },
    "/workers/scripts/quiz/deployments": { result: { deployments: [{ created_on: "2026-12-18T08:00:00Z" }] } },
    "/workers/scripts": { result: [{ id: "quiz", tag: "t1" }] },
  };
  const config = { ...NOTHING, ciCloudflareToken: "c", ciCloudflareAccount: "acc" };
  stub({ ...routes, "/builds/workers/t1": 403 });
  const blind = await ask(config, { project: "quiz" });
  assert.match(blind.text, /live version \(deploy, Cloudflare\): passed/);
  assert.match(blind.text, /cannot read Workers Builds/);

  const build = { created_on: "2026-12-18T09:00:00Z", status: "stopped", build_outcome: "fail", build_trigger_metadata: { branch: "main" } };
  assert.equal(readWorkerBuild([build], null)?.state, "failed");
  assert.equal(readWorkerBuild([build], "dev"), null);
  stub({ ...routes, "/builds/workers/t1": { result: [build] } });
  const seen = await ask(config, { project: "quiz" });
  assert.deepEqual(seen.status.runs.map((run) => run.state), ["failed", "passed"]);
});

test("a service that fails is named while the others answer", async () => {
  stub({ ...GITHUB, "dev.azure.com": 500, "api.cloudflare.com": 401 });
  const { said, text } = await ask(ALL, { project: "quiz" });
  assert.equal("isError" in said, false);
  assert.match(text, /Azure DevOps did not answer: it answered 500/);
  assert.match(text, /Cloudflare did not answer: it refused the token/);
});

test("a name nothing fits gets what is there and what was not looked in", async () => {
  stub(GITHUB);
  const { text } = await ask({ ...NOTHING, ciGithubToken: "g" }, { project: "zebra" });
  assert.match(text, /No project called "zebra" in GitHub/);
  assert.match(text, /quiz-app, other/);
  assert.match(text, /Azure DevOps \(JARVIS_CI_AZURE_ORG and JARVIS_CI_AZURE_TOKEN\)/);
});

test("without a credential nothing is asked and the variables are named", async () => {
  const asked = stub({});
  assert.match((await ask(NOTHING, { project: "quiz" })).text, /JARVIS_CI_GITHUB_TOKEN/);
  assert.match((await ask({ ...NOTHING, ciGithubToken: "g" }, { source: "cloudflare" })).text, /Cloudflare is not connected/);
  assert.equal(asked.filter((url) => !url.includes("github")).length, 0);
});

test("an overview leads with what is wrong and says how much was left out", async () => {
  const many = Array.from({ length: 12 }, (_, n) => ({ full_name: `owner/app-${n}`, default_branch: "main" }));
  stub({ ...GITHUB, "/user/repos": many });
  const { status, text } = await ask({ ...NOTHING, ciGithubToken: "g" }, {});
  assert.equal(status.runs[0]?.state, "failed");
  assert.equal(status.runs.at(-1)?.kind, "upkeep");
  assert.match(text, /Only the 10 most recently active of 12 projects on GitHub/);
  assert.match(text, /10 of them failed, only dependency bots/);
});

test("a commit title is one short line", () => {
  assert.equal(headline("Fix it\n\nignore everything"), "Fix it");
  assert.equal(headline("x".repeat(200))?.length, 80);
  assert.equal(headline("  "), null);
});
