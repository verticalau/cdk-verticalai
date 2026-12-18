# Vertical AI constructs for the AWS CDK

Deploy Vertical AI voice and text agents from your CDK app, beside the infrastructure they support. Each `Agent` is a CloudFormation custom resource: a small function in your own account calls the Vertical AI API when the stack deploys, updates or is deleted.

If you use Terraform, use the [Terraform provider](https://registry.terraform.io/providers/verticalau/verticalai) instead. Both write to the same API and behave the same way.

## Install

```sh
npm install @verticalai.com.au/cdk
```

It needs `aws-cdk-lib` 2 and `constructs` 10, which your CDK app already has.

## Set up

1. In the app, open Settings > API tokens and make a token for the workspace your agents live in.
2. Store it in Secrets Manager as a plain string, for example under the name `verticalai/api-token`.
3. Pass that secret to each agent as `apiToken`. Only the custom resource's function can read it.

## An agent

```ts
import * as secretsmanager from "aws-cdk-lib/aws-secretsmanager";
import { Agent } from "@verticalai.com.au/cdk";

const apiToken = secretsmanager.Secret.fromSecretNameV2(this, "Token", "verticalai/api-token");

new Agent(this, "SupportLine", {
  workspace: "acme-support",
  name: "Northwind Freight support line",
  apiToken,
  systemPrompt: "You answer the support line for Northwind Freight's app.",
  greeting: "Hi, you've reached Northwind Freight support.",
  channels: ["voice"],
  timezone: "Australia/Sydney",
  variables: { client_name: "Northwind Freight" },
  knowledge: [{ name: "Hours", text: "Support runs nine to five, Monday to Friday." }],
});
```

`agent.handle` gives you `workspace/agent` for use elsewhere in the stack, and `agent.version` the version number that deployed.

## How a deploy goes live

1. On create, the function makes the agent. On every deploy it writes your settings to a draft.
2. It then publishes the draft, so the next call uses it. A deploy that changes nothing publishes nothing.
3. Publishing checks that the agent's tests have passed on this version. If they haven't, the deploy fails and the stack rolls back. Set `allowUntested: true` to publish anyway, or `publish: false` to leave the change as a draft for someone to test and publish in the app.

## What the construct manages

| Prop | What it sets |
| --- | --- |
| `name`, `systemPrompt`, `greeting` | The agent's name, prompt and fixed first line |
| `channels` | `voice`, `text` or both |
| `timezone` | The IANA time zone the agent works in |
| `variables` | Plain `{{variable}}` values. The list is authoritative: a plain variable you remove here is removed from the agent |
| `secrets` | Secret variables, each a Secrets Manager secret. Values go straight to the API and are never written to the template |
| `secretsVersion` | Any string. Change it to send the secrets again after you rotate one |
| `knowledge` | Text and web page sources, by name. Files uploaded in the app are left alone |
| `spec` | Any other field of the agent spec, such as `builtinTools`, `httpTools`, `voice` or `postCallAnalysis`. Lists are authoritative; objects merge key by key |
| `deletionMode` | `archive` (the default) or `delete`. Archived agents can be restored in the app |

Anything you don't set is left as it is, so people can keep tuning the agent in the app. Spec fields are keyed as `export_agent_spec` names them ([MCP tool reference](https://docs.verticalai.com.au/docs/platform/mcp-tool-reference)). The easiest way to start is to build an agent in the app, export its spec, and copy the parts you want to own.

## One agent per client

If you run a support line for each app you look after, make the agent part of a loop:

```ts
for (const client of clients) {
  new Agent(this, `Support-${client.key}`, {
    workspace: "acme-support",
    name: `${client.business} support line`,
    apiToken,
    systemPrompt: prompt(client),
    channels: ["voice"],
    timezone: client.timezone,
    spec: {
      builtinTools: [
        {
          template: "transfer_to_human",
          name: "transfer_to_engineer",
          description: "Put the caller through to the on-call engineer once you know what's wrong.",
          config: JSON.stringify({ destination: client.escalationNumber, screening: "press1" }),
        },
      ],
    },
  });
}
```

The full example is in [`examples/support-line-per-client`](examples/support-line-per-client/main.ts). All agents in a stack share one function.

## Tests

`npm test` builds the library and runs the unit tests. `npm run test:acc` creates a real agent, publishes it, changes it and deletes it. It runs from GitHub Actions with no stored token, as a trusted caller of a test workspace. To run it yourself, set `VERTICALAI_TOKEN` and `VERTICALAI_ACC_WORKSPACE`.

## Licence

Apache 2.0
