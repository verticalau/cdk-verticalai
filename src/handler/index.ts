import { GetSecretValueCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { Api, AgentProps, applyAgent, createAgent, removeAgent } from "./api";

interface Event {
  RequestType: "Create" | "Update" | "Delete";
  PhysicalResourceId?: string;
  ResourceProperties: { ApiTokenSecretArn: string; BaseUrl: string; Agent: string };
  OldResourceProperties?: { Agent: string };
}

const secrets = new SecretsManagerClient({});

const secretValue = async (arn: string): Promise<string> => {
  const out = await secrets.send(new GetSecretValueCommand({ SecretId: arn }));
  if (!out.SecretString) throw new Error(`Secret ${arn} has no string value`);
  return out.SecretString;
};

export const onEvent = async (event: Event): Promise<{ PhysicalResourceId: string; Data: Record<string, string> }> => {
  const props = JSON.parse(event.ResourceProperties.Agent) as AgentProps;
  const api = new Api(event.ResourceProperties.BaseUrl, () => secretValue(event.ResourceProperties.ApiTokenSecretArn));
  if (event.RequestType === "Delete") {
    await removeAgent(api, event.PhysicalResourceId!, props.deletionMode);
    return { PhysicalResourceId: event.PhysicalResourceId!, Data: {} };
  }
  const old = event.OldResourceProperties ? (JSON.parse(event.OldResourceProperties.Agent) as AgentProps) : undefined;
  const handle =
    event.RequestType === "Update" && old?.workspace === props.workspace
      ? event.PhysicalResourceId!
      : await createAgent(api, props);
  const version = await applyAgent(api, handle, props, secretValue);
  return { PhysicalResourceId: handle, Data: { Handle: handle, Version: String(version.number) } };
};
