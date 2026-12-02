# Postyard for OpenClaw

> **Status:** 0.1.0, not on ClawHub or npm yet. Install it from a clone of this repository, as below.

Lets an OpenClaw agent read a mailbox on your own domain and write reply drafts. You review and send them from your normal mail app. Optionally, each new message starts a turn of an agent you choose.

**Draft-only access is enforced by the server.** You give the plugin a Postyard API key with the `read_draft` preset, limited to the domains you choose (or, with the API, to single mailboxes). Postyard's server refuses to send with that key and answers "not found" for every mailbox outside that limit, whatever the agent is told or decides. The plugin does not rely on a prompt for either.

## Set up

1. In Postyard, open [Agents & API > API keys](https://app.postyard.dev/developer/api-keys) and create a key with the **Read and draft** preset, limited to the domains this agent may use. The API can also limit a key to single mailboxes.
2. Build the plugin and install it. OpenClaw asks for `--force` for a plugin that is not from ClawHub, and for consent to its capabilities:

   ```bash
   git clone https://github.com/postyard-mail/openclaw-plugin && cd openclaw-plugin
   npm ci --ignore-scripts && npm run build
   openclaw plugins install "$PWD" --force --accept-capabilities
   ```

   Once it is on ClawHub: `openclaw plugins install @postyard-mail/openclaw-postyard`.

3. Configure it. The key can be a string or a SecretRef:

   ```json5
   {
     plugins: {
       entries: {
         postyard: {
           enabled: true,
           config: {
             apiKey: { source: "store", provider: "default", id: "POSTYARD_API_KEY" },
           },
         },
       },
     },
   }
   ```

4. Ask the agent to check its access. `postyard_status` shows the key's scopes and limits and says whether it can send.

## Tools

`postyard_status`, `postyard_list_mailboxes`, `postyard_list_conversations`, `postyard_get_conversation`, `postyard_get_message`, `postyard_create_draft`, `postyard_create_reply_draft`, `postyard_mark_handled`, and `postyard_send_draft`, which is off.

Results are marked as network content. No tool edits or deletes a draft, so the plugin never changes one you have already worked on.

## New mail

Add `inbound` to start a turn for each new message. The plugin polls the API, so it needs no public URL and no extra permission. Use a separate, restricted agent:

```json5
{
  agents: {
    entries: {
      mail: {
        workspace: "~/.openclaw/workspace-mail",
        sandbox: { mode: "all", scope: "session", workspaceAccess: "none" },
        tools: {
          profile: "minimal",
          alsoAllow: ["postyard_get_message", "postyard_create_reply_draft", "postyard_mark_handled"],
          deny: ["group:fs", "group:runtime", "group:web", "browser", "cron", "gateway", "nodes"],
        },
      },
    },
  },
  plugins: {
    entries: {
      postyard: {
        config: {
          inbound: { agentId: "mail", pollSeconds: 60 },
        },
      },
    },
  },
}
```

- Mail already in the mailbox when monitoring begins is not announced. Only mail in the inbox is: Junk, Trash and other folders are ignored. `mailboxIds` narrows it further.
- The turn's text contains the conversation and message ids only. Nothing a sender wrote reaches the agent until it reads the message with a tool.
- Each conversation has its own session, so one sender's mail is not in another's context.
- **Treat every sender as unverified.** Postyard's API does not report SPF, DKIM or DMARC results, so the plugin has no sender allowlist. What limits a hostile message is the key: through these tools the agent can write a bad draft or mark mail handled, and it cannot send. Someone who gets the key itself can also delete unsent drafts and move mail to Trash, which can be restored.

## Turn sending on

Sending needs all three:

1. An API key with the `read_draft_send` preset. With a `read_draft` key the server answers `missing_scope`.
2. `enableSend: true` in the plugin's config, which `openclaw security audit` flags.
3. `postyard_send_draft` in the agent's tool allowlist. It is an optional tool, so an agent without that entry never sees it.

## What it does on your machine

- **Network:** requests to `https://api.postyard.dev` (or the `baseUrl` you set) with a `postyard-openclaw/<version>` User-Agent. Redirects are refused.
- **Data:** subjects, people, bodies and attachment names of the mailboxes the key allows go to your model. Attachments are not downloaded.
- **Stored state:** with `inbound`, a poll position and the ids of announced messages (7 days after they were last listed) in OpenClaw's plugin store.
- **No** telemetry, shell commands or files.

## Why this is not a channel plugin

A channel is where people talk to the agent, and OpenClaw delivers every reply, notice and error of the agent through the channel's outbound adapter. For email that means sending. Three things in the current plugin API make a draft-only channel unreasonable:

1. A channel's outbound adapter has to report a delivered message. A draft is not delivered, so receipts, retries and the shared `message` tool would report something that did not happen, and scheduled announcements and error notices would become drafts to customers.
2. Channel access policy (allowlists, pairing) needs a sender identity. Postyard's API gives the `From` address without authentication results, and that address can be forged.
3. `api.runtime.hooks.dispatchHookAgentTurn`, which the bundled IMAP plugin uses to wrap untrusted email, is limited to bundled and trusted official plugins. This plugin starts a turn with `api.runtime.system.enqueueSessionEvent` and passes ids instead of mail.

So it is a tool plugin with a polling service.

## Develop

```bash
npm ci --ignore-scripts
npm run typecheck
npm test
npm run build
npx clawhub@0.27.0 package validate .
```

The tests use a local mock of the API. Report a security problem as [SECURITY.md](SECURITY.md) says.

## License

[MIT](LICENSE)
