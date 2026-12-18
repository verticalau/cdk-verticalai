export type Fields = Record<string, unknown>;

export interface AgentProps {
  workspace: string;
  name: string;
  systemPrompt?: string;
  greeting?: string;
  channels?: string[];
  timezone?: string;
  variables?: Record<string, string>;
  knowledge?: Fields[];
  spec?: Fields;
  secretArns?: Record<string, string>;
  publish?: boolean;
  allowUntested?: boolean;
  deletionMode?: "archive" | "delete";
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    detail: string,
  ) {
    super(`Vertical AI API ${status} ${code}: ${detail}`);
  }
}

export class Api {
  constructor(
    private readonly baseUrl: string,
    private readonly token: () => Promise<string>,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  async call<T = Fields>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${await this.token()}`,
      Accept: "application/json",
      "User-Agent": "verticalai-cdk/0.1",
    };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (method === "POST") headers["Idempotency-Key"] = `cdk-${crypto.randomUUID()}`;
    for (let attempt = 0; ; attempt++) {
      const res = await this.fetcher(`${this.baseUrl}/api/v1${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await res.text();
      const parsed = text ? (JSON.parse(text) as Fields) : {};
      if (res.ok) return parsed as T;
      const retry = [429, 502, 503, 504].includes(res.status) || parsed.code === "idempotency_key_in_use";
      if (!retry || attempt >= 4) {
        throw new ApiError(res.status, String(parsed.code ?? `http_${res.status}`), String(parsed.detail ?? parsed.title ?? text.slice(0, 300)));
      }
      const after = Number(res.headers.get("retry-after"));
      await new Promise((r) => setTimeout(r, Number.isFinite(after) && after > 0 ? after * 1000 : 500 * 2 ** attempt));
    }
  }
}

const agentPath = (handle: string): string => {
  const [workspace, agent] = handle.split("/");
  return `/workspaces/${encodeURIComponent(workspace)}/agents/${encodeURIComponent(agent)}`;
};

const channelFor = (channels: string[] | undefined): string | undefined => {
  if (!channels) return undefined;
  const voice = channels.includes("voice");
  const text = channels.includes("text");
  return voice && text ? "both" : text ? "text" : "voice";
};

export const specParts = (props: AgentProps, current: Fields): { merge: Fields; replace: Fields } => {
  const merge: Fields = { name: props.name };
  const replace: Fields = {};
  const typed: Array<[string, unknown]> = [
    ["systemPrompt", props.systemPrompt],
    ["greeting", props.greeting],
    ["channels", props.channels],
  ];
  for (const [key, value] of typed) if (value !== undefined) merge[key] = value;
  for (const [key, value] of Object.entries(props.spec ?? {})) {
    if (Array.isArray(value)) replace[key] = value;
    else merge[key] = value;
  }
  if (props.timezone !== undefined) {
    merge.settings = { ...((merge.settings as Fields | undefined) ?? {}), timezone: props.timezone };
  }
  if (props.variables !== undefined) {
    const kept = ((current.variables as Fields[] | undefined) ?? []).filter((v) => !("value" in v) || v.secret === true || "default" in v);
    replace.variables = [
      ...Object.keys(props.variables).sort().map((name) => ({ name, value: props.variables![name] })),
      ...kept,
    ];
  }
  if (props.knowledge !== undefined) {
    const kept = ((current.knowledge as Fields[] | undefined) ?? []).filter((k) => k.file === true);
    replace.knowledge = [...props.knowledge, ...kept];
  }
  return { merge, replace };
};

export interface Version {
  number: number;
  isPublished: boolean;
}

export const readSpec = (api: Api, handle: string) =>
  api.call<{ version: Version; spec: Fields; secrets: Array<{ name: string; hasValue: boolean }> }>("GET", `${agentPath(handle)}/spec`);

export const createAgent = async (api: Api, props: AgentProps): Promise<string> => {
  const created = await api.call<{ agent?: string; slug?: string }>("POST", `/workspaces/${encodeURIComponent(props.workspace)}/agents`, {
    name: props.name,
    systemPrompt: props.systemPrompt,
    channel: channelFor(props.channels),
    timezone: props.timezone,
  });
  if (created.slug) return `${props.workspace}/${created.slug}`;
  if (created.agent) return created.agent;
  throw new Error("The API created the agent but returned no handle");
};

const ensureDraft = async (api: Api, handle: string): Promise<void> => {
  const { version } = await readSpec(api, handle);
  if (version.isPublished) await api.call("POST", `${agentPath(handle)}/versions`, {});
};

export const applyAgent = async (
  api: Api,
  handle: string,
  props: AgentProps,
  secretValue: (arn: string) => Promise<string>,
): Promise<Version> => {
  const { spec } = await readSpec(api, handle);
  const { merge, replace } = specParts(props, spec);
  await api.call("PATCH", agentPath(handle), { ...merge, confirm: true });
  if (Object.keys(replace).length > 0) await api.call("PATCH", agentPath(handle), { ...replace, replace: true, confirm: true });
  const secrets = Object.entries(props.secretArns ?? {});
  if (secrets.length > 0) {
    await ensureDraft(api, handle);
    for (const [name, arn] of secrets) {
      await api.call("PUT", `${agentPath(handle)}/secrets/${encodeURIComponent(name)}`, { value: await secretValue(arn) });
    }
  }
  const { version } = await readSpec(api, handle);
  if (props.publish === false || version.isPublished) return version;
  const published = await api.call<{ version?: Version }>("POST", `${agentPath(handle)}/versions/publish`, {
    confirm: true,
    ...(props.allowUntested ? { acknowledgeSuite: true } : {}),
  });
  return published.version ?? { ...version, isPublished: true };
};

export const removeAgent = async (api: Api, handle: string, mode: "archive" | "delete" | undefined): Promise<void> => {
  try {
    await api.call("DELETE", `${agentPath(handle)}?confirm=true`);
  } catch (err) {
    if (!(err instanceof ApiError && err.status === 404)) throw err;
  }
  if (mode === "delete") {
    try {
      await api.call("POST", "/operations/permanent_delete_agent", { agent: handle, confirm: true });
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 404)) throw err;
    }
  }
};
