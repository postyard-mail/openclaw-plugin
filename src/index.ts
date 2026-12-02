import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";
import { PostyardClient } from "./client.ts";
import { type Cursor, type InboundConfig, poll } from "./inbound.ts";
import { DRAFT_TOOLS, type PostyardTool, SEND_TOOL } from "./tools.ts";

interface Config {
  apiKey?: string;
  baseUrl?: string;
  enableSend?: boolean;
  inbound?: InboundConfig;
}

export default definePluginEntry({
  id: "postyard",
  name: "Postyard",
  description: "Read a Postyard mailbox and write reply drafts a person reviews. Draft-only by default.",
  register(api) {
    const config = (api.pluginConfig ?? {}) as Config;

    const agentTool = (definition: PostyardTool) => ({
      name: definition.name,
      label: definition.label,
      description: definition.description,
      parameters: definition.parameters,
      resultContentSource: "network" as const,
      async execute(_toolCallId: string, params: unknown, signal?: AbortSignal) {
        const details = await definition.run(new PostyardClient(config), params as never, signal);
        return { content: [{ type: "text" as const, text: JSON.stringify(details) }], details };
      },
    });

    for (const definition of DRAFT_TOOLS) api.registerTool(agentTool(definition), { workspaceAccess: false });
    // Off unless the operator sets enableSend, and then still only for agents that allowlist it.
    api.registerTool(() => (config.enableSend === true ? agentTool(SEND_TOOL) : null), {
      name: SEND_TOOL.name,
      optional: true,
      workspaceAccess: false,
    });

    const inbound = config.inbound;
    if (api.registrationMode !== "full" || !inbound) return;
    api.registerService({
      id: "postyard-inbound",
      apiVersion: 2,
      start({ scheduler, logger }) {
        const client = new PostyardClient(config);
        const cursors = api.runtime.state.openKeyedStoreV2<Cursor>({
          namespace: "inbound-cursor",
          maxEntries: 256,
          overflowPolicy: "reject-new",
        });
        const claims = api.runtime.state.openKeyedStoreV2<{ at: string }>({
          namespace: "inbound-claim",
          maxEntries: 20_000,
          defaultTtlMs: 7 * 24 * 60 * 60 * 1_000,
        });
        scheduler.schedule({
          id: "poll",
          delayMs: 0,
          everyMs: Math.max(30, inbound.pollSeconds ?? 60) * 1_000,
          run: async () => {
            const mailboxes = inbound.mailboxIds?.length ? inbound.mailboxIds : [undefined];
            for (const mailboxId of mailboxes) {
              await poll(
                {
                  client,
                  config: inbound,
                  cursors,
                  claims,
                  dispatch: (turn) =>
                    api.runtime.system.enqueueSessionEvent(turn.text, {
                      agentId: turn.agentId,
                      sessionKey: turn.sessionKey,
                      createIfMissing: true,
                    }).accepted,
                  warn: (message) => logger.warn(message),
                  signal: scheduler.signal,
                },
                mailboxId,
              );
            }
          },
        });
      },
    });
  },
});
