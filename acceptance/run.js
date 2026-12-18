const assert = require("node:assert/strict");
const { Api, applyAgent, createAgent, readSpec, removeAgent } = require("../lib/handler/api");

const baseUrl = process.env.VERTICALAI_BASE_URL ?? "https://app.verticalai.com.au";
const workspace = process.env.VERTICALAI_ACC_WORKSPACE;
if (!workspace) throw new Error("Set VERTICALAI_ACC_WORKSPACE");

const githubToken = async () => {
  const url = new URL(process.env.ACTIONS_ID_TOKEN_REQUEST_URL);
  url.searchParams.set("audience", baseUrl);
  const res = await fetch(url, { headers: { Authorization: `Bearer ${process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}` } });
  if (!res.ok) throw new Error(`GitHub OIDC token request failed: ${res.status}`);
  return (await res.json()).value;
};

const token = process.env.VERTICALAI_TOKEN ? async () => process.env.VERTICALAI_TOKEN : githubToken;

const main = async () => {
  const api = new Api(baseUrl, token);
  const suffix = Date.now().toString(36);
  const props = {
    workspace,
    name: `cdk-acc-${suffix}`,
    systemPrompt: "You are a test agent made by the CDK acceptance run. Say goodbye and end the call.",
    greeting: "Hello, this is a test line.",
    channels: ["voice"],
    timezone: "Australia/Sydney",
    variables: { client: "northwind" },
    knowledge: [{ name: "Hours", text: "Open nine to five on weekdays." }],
    allowUntested: true,
    deletionMode: "delete",
  };
  const handle = await createAgent(api, props);
  console.log(`created ${handle}`);
  try {
    const first = await applyAgent(api, handle, props, async () => "");
    assert.equal(first.isPublished, true);
    const again = await applyAgent(api, handle, props, async () => "");
    assert.equal(again.number, first.number, "a second deploy with nothing new must not publish");
    const changed = { ...props, greeting: "Hello, this is the updated test line.", variables: { client: "bluegum" } };
    const second = await applyAgent(api, handle, changed, async () => "");
    assert.ok(second.number > first.number);
    const { spec, version } = await readSpec(api, handle);
    assert.equal(version.isPublished, true);
    assert.equal(spec.greeting, changed.greeting);
    assert.equal(spec.variables.find((v) => v.name === "client")?.value, "bluegum");
    console.log(`published v${first.number}, then v${second.number}`);
  } finally {
    await removeAgent(api, handle, "delete");
    console.log(`deleted ${handle}`);
  }
};

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
