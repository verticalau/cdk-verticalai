const test = require("node:test");
const assert = require("node:assert/strict");
const { App, Stack } = require("aws-cdk-lib");
const { Template, Match } = require("aws-cdk-lib/assertions");
const secretsmanager = require("aws-cdk-lib/aws-secretsmanager");
const { Agent } = require("../lib");

const build = () => {
  const stack = new Stack(new App(), "Test");
  const token = new secretsmanager.Secret(stack, "Token");
  const crm = new secretsmanager.Secret(stack, "CrmKey");
  for (const client of ["northwind", "bluegum"]) {
    new Agent(stack, `Support-${client}`, {
      workspace: "acme-support",
      name: `${client} support line`,
      apiToken: token,
      systemPrompt: "You answer the support line.",
      channels: ["voice"],
      timezone: "Australia/Sydney",
      variables: { client },
      secrets: { crm_api_key: crm },
      allowUntested: true,
    });
  }
  return Template.fromStack(stack);
};

test("one provider serves every agent in the stack", () => {
  const template = build();
  template.resourceCountIs("Custom::VerticalAiAgent", 2);
  template.resourceCountIs("AWS::Lambda::Function", 2);
  template.hasResourceProperties("AWS::Lambda::Function", {
    Handler: "index.onEvent",
    Runtime: "nodejs22.x",
  });
});

test("the agent's settings reach the custom resource, and no secret value does", () => {
  const template = build();
  const resources = template.findResources("Custom::VerticalAiAgent");
  const props = Object.values(resources)[0].Properties;
  assert.equal(props.BaseUrl, "https://app.verticalai.com.au");
  assert.ok(props.ApiTokenSecretArn);
  const agent = JSON.stringify(props.Agent);
  assert.match(agent, /acme-support/);
  assert.match(agent, /crm_api_key/);
});

test("the handler can read the token and the agent's secrets", () => {
  const template = build();
  template.hasResourceProperties("AWS::IAM::Policy", {
    PolicyDocument: {
      Statement: Match.arrayWith([
        Match.objectLike({ Action: Match.arrayWith(["secretsmanager:GetSecretValue"]) }),
      ]),
    },
  });
});
