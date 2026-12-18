const test = require("node:test");
const assert = require("node:assert/strict");
const { Api, applyAgent, createAgent, removeAgent, specParts } = require("../lib/handler/api");

const fakeApi = () => {
  const state = { version: { number: 1, isPublished: false }, spec: {}, calls: [], secrets: {}, archived: false, deleted: false };
  const fetcher = async (url, init) => {
    const path = new URL(url).pathname.replace("/api/v1", "");
    const body = init.body ? JSON.parse(init.body) : undefined;
    state.calls.push(`${init.method} ${path}`);
    const json = (status, data) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
    if (init.method === "POST" && path === "/workspaces/lab/agents") return json(201, { slug: "support", agent: "lab/support" });
    if (init.method === "GET" && path.endsWith("/spec")) return json(200, { version: state.version, spec: state.spec, secrets: [] });
    if (init.method === "PATCH") {
      const { confirm, replace, ...rest } = body;
      const changed = Object.entries(rest).some(([k, v]) => JSON.stringify(state.spec[k]) !== JSON.stringify(v));
      state.spec = { ...state.spec, ...rest };
      if (changed && state.version.isPublished) state.version = { number: state.version.number + 1, isPublished: false };
      return json(200, { diagnostics: [], errorCount: 0 });
    }
    if (init.method === "POST" && path.endsWith("/versions")) {
      state.version = { number: state.version.number + 1, isPublished: false };
      return json(200, {});
    }
    if (init.method === "PUT" && path.includes("/secrets/")) {
      state.secrets[path.split("/").pop()] = body.value;
      return json(200, {});
    }
    if (init.method === "POST" && path.endsWith("/versions/publish")) {
      if (!body.acknowledgeSuite) return json(409, { code: "suite_not_green", detail: "untested" });
      state.version = { ...state.version, isPublished: true };
      return json(200, { version: state.version });
    }
    if (init.method === "DELETE") {
      state.archived = true;
      return new Response(null, { status: 204 });
    }
    if (path === "/operations/permanent_delete_agent") {
      state.deleted = true;
      return json(200, {});
    }
    return json(404, { code: "not_found" });
  };
  return { state, api: new Api("https://example.test", async () => "vai_pat_test", fetcher) };
};

test("creates, writes, sets secrets and publishes", async () => {
  const { state, api } = fakeApi();
  const props = { workspace: "lab", name: "Support", systemPrompt: "Hi", secretArns: { crm_api_key: "arn:a" }, allowUntested: true };
  const handle = await createAgent(api, props);
  assert.equal(handle, "lab/support");
  const version = await applyAgent(api, handle, props, async () => "s3cret");
  assert.equal(version.isPublished, true);
  assert.equal(state.spec.systemPrompt, "Hi");
  assert.equal(state.secrets.crm_api_key, "s3cret");
});

test("a second deploy with nothing new publishes nothing", async () => {
  const { state, api } = fakeApi();
  const props = { workspace: "lab", name: "Support", allowUntested: true };
  await applyAgent(api, "lab/support", props, async () => "");
  state.calls.length = 0;
  state.patchesOpenDraft = false;
  const version = await applyAgent(api, "lab/support", props, async () => "");
  assert.equal(version.isPublished, true);
  assert.ok(!state.calls.some((c) => c.endsWith("/versions/publish")));
});

test("publish refuses an untested agent unless allowUntested is set", async () => {
  const { api } = fakeApi();
  await assert.rejects(applyAgent(api, "lab/support", { workspace: "lab", name: "Support" }, async () => ""), /suite_not_green/);
});

test("publish false leaves a draft", async () => {
  const { state, api } = fakeApi();
  const version = await applyAgent(api, "lab/support", { workspace: "lab", name: "Support", publish: false }, async () => "");
  assert.equal(version.isPublished, false);
  assert.ok(!state.calls.some((c) => c.endsWith("/versions/publish")));
});

test("delete archives by default and deletes for good when asked", async () => {
  const a = fakeApi();
  await removeAgent(a.api, "lab/support", undefined);
  assert.equal(a.state.archived, true);
  assert.equal(a.state.deleted, false);
  const b = fakeApi();
  await removeAgent(b.api, "lab/support", "delete");
  assert.equal(b.state.deleted, true);
});

test("plain variables replace, secret ones are kept", () => {
  const { merge, replace } = specParts(
    { workspace: "lab", name: "Support", variables: { client: "northwind" }, timezone: "Australia/Perth" },
    { variables: [{ name: "old", value: "x" }, { name: "crm_api_key", secret: true }] },
  );
  assert.deepEqual(merge.settings, { timezone: "Australia/Perth" });
  assert.deepEqual(replace.variables, [{ name: "client", value: "northwind" }, { name: "crm_api_key", secret: true }]);
});
