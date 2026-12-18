import * as path from "node:path";
import { CustomResource, Duration, Stack } from "aws-cdk-lib";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as logs from "aws-cdk-lib/aws-logs";
import * as secretsmanager from "aws-cdk-lib/aws-secretsmanager";
import * as cr from "aws-cdk-lib/custom-resources";
import { Construct } from "constructs";

export interface KnowledgeSource {
  readonly name: string;
  readonly text?: string;
  readonly url?: string;
}

export interface AgentProps {
  readonly workspace: string;
  readonly name: string;
  readonly apiToken: secretsmanager.ISecret;
  readonly systemPrompt?: string;
  readonly greeting?: string;
  readonly channels?: Array<"voice" | "text">;
  readonly timezone?: string;
  readonly variables?: Record<string, string>;
  readonly knowledge?: KnowledgeSource[];
  readonly spec?: Record<string, unknown>;
  readonly secrets?: Record<string, secretsmanager.ISecret>;
  readonly secretsVersion?: string;
  readonly publish?: boolean;
  readonly allowUntested?: boolean;
  readonly deletionMode?: "archive" | "delete";
  readonly baseUrl?: string;
}

const PROVIDER_ID = "VerticalAiAgentProvider";

export class Agent extends Construct {
  readonly handle: string;
  readonly version: string;

  constructor(scope: Construct, id: string, props: AgentProps) {
    super(scope, id);
    const provider = Agent.provider(this);
    props.apiToken.grantRead(provider.onEventHandler);
    for (const secret of Object.values(props.secrets ?? {})) secret.grantRead(provider.onEventHandler);
    const agent = {
      workspace: props.workspace,
      name: props.name,
      systemPrompt: props.systemPrompt,
      greeting: props.greeting,
      channels: props.channels,
      timezone: props.timezone,
      variables: props.variables,
      knowledge: props.knowledge,
      spec: props.spec,
      secretArns: props.secrets
        ? Object.fromEntries(Object.entries(props.secrets).map(([name, secret]) => [name, secret.secretArn]))
        : undefined,
      secretsVersion: props.secretsVersion,
      publish: props.publish,
      allowUntested: props.allowUntested,
      deletionMode: props.deletionMode,
    };
    const resource = new CustomResource(this, "Resource", {
      serviceToken: provider.serviceToken,
      resourceType: "Custom::VerticalAiAgent",
      properties: {
        ApiTokenSecretArn: props.apiToken.secretArn,
        BaseUrl: props.baseUrl ?? "https://app.verticalai.com.au",
        Agent: Stack.of(this).toJsonString(agent),
      },
    });
    this.handle = resource.getAttString("Handle");
    this.version = resource.getAttString("Version");
  }

  private static provider(scope: Construct): cr.Provider {
    const stack = Stack.of(scope);
    const existing = stack.node.tryFindChild(PROVIDER_ID) as cr.Provider | undefined;
    if (existing) return existing;
    const onEvent = new lambda.Function(stack, `${PROVIDER_ID}Handler`, {
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      handler: "index.onEvent",
      code: lambda.Code.fromAsset(path.join(__dirname, "handler")),
      timeout: Duration.minutes(5),
      memorySize: 256,
      logGroup: new logs.LogGroup(stack, `${PROVIDER_ID}Logs`, { retention: logs.RetentionDays.ONE_MONTH }),
    });
    return new cr.Provider(stack, PROVIDER_ID, { onEventHandler: onEvent });
  }
}
