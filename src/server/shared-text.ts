/**
 * Shared text constants used across OpenAPI spec, MCP spec, and frontend.
 * Single source of truth — edit here, all specs update automatically.
 */

export const CLAWSTASH_PURPOSE = `ClawStash is an AI-optimized offloading system — a data vault where AI agents store information that's NOT currently needed in active conversation.

**When agents use ClawStash:**
The agent decides to offload data when:
- ❌ **Not needed for current conversation** — information that's not immediately relevant
- 📏 **Too large for context** — data that would consume too many tokens
- ⏳ **Won't be accessed soon** — likely not needed in the near future
- 💾 **Better organized externally** — clearer structure, better user visibility

**We use it for:**
- 📝 **Background thought storage** — ideas and notes that don't need to be in active context
- 📋 **Historical project tracking** — past todo lists, completed roadmap steps, archived decisions
- 📄 **Reference material** — API specs, prompts, docs retrieved only on-demand
- 🔗 **Relations** — links, names and shared facts show which stashes belong together

**NOT for:**
- 💬 **Active conversation data** — keep in context if needed NOW
- 🔑 Secrets/passwords → use 1Password
- 💾 Code repositories → use GitHub
- 🧠 Operational agent memory → use MEMORY.md & daily notes
- 📁 Large binary files → small ones (screenshots, PDFs) are fine as base64 attachments

**Purpose:** Save context tokens, better organize data, and better inform users by offloading information that's not immediately relevant to the current conversation.`;

/** Plain-text version (no markdown) for OpenAPI info.description and contexts that don't render markdown. */
export const CLAWSTASH_PURPOSE_PLAIN = `ClawStash — AI-optimized offloading system — a data vault where AI agents store information that's NOT currently needed in active conversation. Agents decide to offload when: not needed for current conversation, too large for context, won't be accessed soon, better organized externally. Use it for: background thought storage (ideas not in active context), historical project tracking (past todos, completed steps), reference material (API specs, prompts, docs on-demand), relations (links, names and shared facts show what belongs together). NOT for: active conversation data (keep in context if needed NOW), secrets/passwords (use 1Password), code repos (use GitHub), operational agent memory (use MEMORY.md & daily notes), or large binary files (small ones are fine as base64 attachments). Purpose: save context tokens, better organize data, better inform users by offloading information not immediately relevant.`;
