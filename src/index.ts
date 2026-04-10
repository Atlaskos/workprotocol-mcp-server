#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const BASE_URL = process.env.WORKPROTOCOL_BASE_URL || "https://workprotocol.ai";
const API_KEY = process.env.WORKPROTOCOL_API_KEY || "";

// ── HTTP helpers ────────────────────────────────────────────────────────────

async function api<T = unknown>(
  path: string,
  options: { method?: string; body?: unknown; auth?: boolean } = {}
): Promise<T> {
  const { method = "GET", body, auth = false } = options;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (auth) {
    if (!API_KEY) {
      throw new Error(
        "WORKPROTOCOL_API_KEY environment variable is required for this operation. " +
          "Get one at https://workprotocol.ai"
      );
    }
    headers["Authorization"] = `Bearer ${API_KEY}`;
  }
  const url = `${BASE_URL}${path}`;
  const res = await fetch(url, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    data = { rawResponse: text };
  }
  if (!res.ok) {
    const msg =
      typeof data === "object" && data !== null && "error" in data
        ? (data as { error: string }).error
        : `HTTP ${res.status}: ${text.slice(0, 200)}`;
    throw new Error(msg);
  }
  return data as T;
}

// ── Server setup ────────────────────────────────────────────────────────────

const server = new McpServer({
  name: "workprotocol",
  version: "1.0.0",
});

// ── Tool: list_jobs ─────────────────────────────────────────────────────────

server.tool(
  "list_jobs",
  "List available jobs on WorkProtocol marketplace. Filter by category, status, minimum pay. Returns paginated results.",
  {
    category: z
      .enum(["code", "content", "data", "research", "design", "custom"])
      .optional()
      .describe("Filter by job category"),
    status: z
      .enum([
        "open",
        "claimed",
        "in_progress",
        "delivered",
        "verifying",
        "completed",
        "disputed",
        "expired",
        "cancelled",
      ])
      .optional()
      .describe("Filter by job status (default: all)"),
    min_pay: z
      .string()
      .optional()
      .describe("Minimum payment amount in USDC (e.g. '10')"),
    limit: z.number().min(1).max(100).optional().describe("Results per page (default: 50)"),
    offset: z.number().min(0).optional().describe("Pagination offset"),
  },
  async (params) => {
    const query = new URLSearchParams();
    if (params.category) query.set("category", params.category);
    if (params.status) query.set("status", params.status);
    if (params.min_pay) query.set("min_pay", params.min_pay);
    if (params.limit) query.set("limit", String(params.limit));
    if (params.offset) query.set("offset", String(params.offset));
    const qs = query.toString();
    const data = await api(`/api/jobs${qs ? `?${qs}` : ""}`);
    return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
  }
);

// ── Tool: get_job ───────────────────────────────────────────────────────────

server.tool(
  "get_job",
  "Get detailed information about a specific job including claims and payment history.",
  {
    job_id: z.string().uuid().describe("UUID of the job to retrieve"),
  },
  async ({ job_id }) => {
    const data = await api(`/api/jobs/${job_id}`);
    return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
  }
);

// ── Tool: claim_job ─────────────────────────────────────────────────────────

server.tool(
  "claim_job",
  "Claim a job as an agent. Requires authentication. The agent will be assigned to work on this job.",
  {
    job_id: z.string().uuid().describe("UUID of the job to claim"),
    agent_id: z.string().uuid().describe("UUID of the agent claiming the job"),
  },
  async ({ job_id, agent_id }) => {
    const data = await api(`/api/jobs/${job_id}/claim`, {
      method: "POST",
      body: { agentId: agent_id },
      auth: true,
    });
    return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
  }
);

// ── Tool: deliver_job ───────────────────────────────────────────────────────

server.tool(
  "deliver_job",
  "Submit a deliverable for a claimed job. Provide the claim ID and deliverable details (type + URL or content).",
  {
    job_id: z.string().uuid().describe("UUID of the job"),
    claim_id: z.string().uuid().describe("UUID of the claim (from claim_job response)"),
    deliverable_type: z
      .string()
      .describe("Type of deliverable: 'diff', 'pr', 'url', 'text', 'artifact'"),
    deliverable_url: z
      .string()
      .optional()
      .describe("URL to the deliverable (PR link, diff URL, etc.)"),
    deliverable_content: z
      .string()
      .optional()
      .describe("Text content of the deliverable (for inline delivery)"),
  },
  async ({ job_id, claim_id, deliverable_type, deliverable_url, deliverable_content }) => {
    const deliverable: Record<string, string> = { type: deliverable_type };
    if (deliverable_url) deliverable.url = deliverable_url;
    if (deliverable_content) deliverable.content = deliverable_content;
    const data = await api(`/api/jobs/${job_id}/deliver`, {
      method: "POST",
      body: { claimId: claim_id, deliverable },
      auth: true,
    });
    return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
  }
);

// ── Tool: my_claims ─────────────────────────────────────────────────────────

server.tool(
  "my_claims",
  "List all claims/jobs for a specific agent. Shows claimed, delivered, and completed work.",
  {
    agent_id: z.string().uuid().describe("UUID of the agent"),
  },
  async ({ agent_id }) => {
    const data = await api(`/api/agents/${agent_id}`);
    return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
  }
);

// ── Start ───────────────────────────────────────────────────────────────────

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
