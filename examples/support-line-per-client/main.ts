import { App, Stack, StackProps } from "aws-cdk-lib";
import * as secretsmanager from "aws-cdk-lib/aws-secretsmanager";
import { Construct } from "constructs";
import { Agent } from "../../src";

interface Client {
  readonly key: string;
  readonly business: string;
  readonly escalationNumber: string;
  readonly timezone: string;
}

const clients: Client[] = [
  { key: "northwind", business: "Northwind Freight", escalationNumber: "+61290000001", timezone: "Australia/Sydney" },
  { key: "bluegum", business: "Bluegum Health", escalationNumber: "+61890000002", timezone: "Australia/Perth" },
];

const prompt = (client: Client) =>
  [
    `You answer the support line for ${client.business}'s app.`,
    "Everything you say is spoken to the caller.",
    "Find out what isn't working and which screen they were on, then pass them to the on-call engineer.",
  ].join("\n\n");

class SupportLines extends Stack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);
    const apiToken = secretsmanager.Secret.fromSecretNameV2(this, "VerticalAiToken", "verticalai/api-token");
    for (const client of clients) {
      new Agent(this, `Support-${client.key}`, {
        workspace: "acme-support",
        name: `${client.business} support line`,
        apiToken,
        systemPrompt: prompt(client),
        greeting: `Hi, you've reached ${client.business} support.`,
        channels: ["voice"],
        timezone: client.timezone,
        variables: { client_name: client.business },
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
  }
}

new SupportLines(new App(), "SupportLines");
