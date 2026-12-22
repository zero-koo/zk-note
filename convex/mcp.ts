// convex/mcp.ts
//
// The MCP route (ADR-0020): Streamable HTTP, stateless, JSON-RPC by hand.
// An agent sends `Authorization: Bearer <API 토큰>` with every request; the
// route hashes it and has `agentTools.whoami` look the hash up before it
// reads the request at all, so a missing, unknown or revoked token gets 401
// and nothing else.
//
// WRAPPER NOTE (ADR-0002): this file imports `httpAction` and so declares a
// raw function, but it resolves no 소유자 and touches no table. Every read
// and write goes through an `agentQuery`/`agentMutation` in `agentTools.ts`,
// which resolves the 소유자 from the token's hash. The raw token is never
// logged or passed on; only its hash leaves this file.
//
// The tool table below is the whole surface. Each tool's `inputSchema` is
// derived from the same validators its function checks, so the description
// an agent reads cannot drift from what the backend accepts.

import type { FunctionReference } from "convex/server";
import { ConvexError, type PropertyValidators, type Validator } from "convex/values";
import { internal } from "./_generated/api";
import { httpAction, type ActionCtx } from "./_generated/server";
import {
  commentTaskArgs,
  createTaskArgs,
  deleteTaskArgs,
  findTasksArgs,
  getTaskArgs,
  listProjectsArgs,
  updateTaskArgs,
} from "./agentTools";
import { LIST_LIMIT } from "./limits";
import { hashToken } from "./tokenHash";

const PROTOCOL_VERSIONS = ["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"];
const LATEST_PROTOCOL_VERSION = PROTOCOL_VERSIONS[PROTOCOL_VERSIONS.length - 1];
const SERVER_INFO = { name: "zk-note", version: "0.1.0" };

type Tool<Args extends PropertyValidators = PropertyValidators> = {
  name: string;
  description: string;
  args: Args;
  describe?: { [K in keyof Args]?: string };
} & (
  | { kind: "query"; ref: FunctionReference<"query", "internal"> }
  | { kind: "mutation"; ref: FunctionReference<"mutation", "internal"> }
);

const tool = <Args extends PropertyValidators>(spec: Tool<Args>): Tool => spec as Tool;

const TASK_REF = "A task: its id, or `project#number` such as `zk-note#12`.";
const DETAIL = "Plain text, one paragraph a line.";
const CRITERIA = "Acceptance criteria: a checklist of its own, apart from the detail and not subtasks. One line of text each.";

const TOOLS: Tool[] = [
  tool({
    name: "create_task",
    kind: "mutation",
    ref: internal.agentTools.create_task,
    args: createTaskArgs,
    description:
      "Create a task. In a project it takes the project's next number, so it can be named `project#number`. " +
      "The task records this token's name as its creator. Returns the task with its criteria.",
    describe: {
      status: "Defaults to todo.",
      detail: DETAIL,
      dueDate: "YYYY-MM-DD.",
      project: "A project name from list_projects.",
      parent: `The parent task. ${TASK_REF}`,
      blockedBy: `Tasks this one waits on. ${TASK_REF}`,
      links: "Web links (PRs, branches, commits): http or https URLs.",
      criteria: `${CRITERIA} All start unchecked.`,
    },
  }),
  tool({
    name: "find_tasks",
    kind: "query",
    ref: internal.agentTools.find_tasks,
    args: findTasksArgs,
    description:
      "Find tasks, leaving out those in the trash. With a query, by relevance; within a project, newest number first; " +
      "a subtask with no project of its own is not among a project's tasks: get_task on its parent lists it; " +
      `otherwise newest first. A query or a project looks at its best or newest ${LIST_LIMIT} tasks before the ` +
      "status and kind filters. Returns summaries; use get_task for detail, criteria, links and the timeline.",
    describe: {
      query: "Words in the title.",
      status: "One status or several. Overrides includeClosed.",
      project: "A project name from list_projects.",
      includeClosed: "Include done and canceled tasks. Defaults to false.",
      limit: `How many to return. Defaults to 50, at most ${LIST_LIMIT}.`,
    },
  }),
  tool({
    name: "get_task",
    kind: "query",
    ref: internal.agentTools.get_task,
    args: getTaskArgs,
    description:
      "Everything about a task: fields, detail as plain text, acceptance criteria, project, parent, children, blockers, links, and its " +
      "timeline of comments and status changes, oldest first. `attachments` are the files the detail shows, which its " +
      "text leaves out, as it does images embedded by URL, link URLs and subtask checkboxes. `createdBy` and each " +
      "timeline entry's `author` are the API token's name when an agent did it, and null when the owner did it in the app. Times are ISO 8601.",
    describe: { task: TASK_REF },
  }),
  tool({
    name: "update_task",
    kind: "mutation",
    ref: internal.agentTools.update_task,
    args: updateTaskArgs,
    description:
      "Change a task. Give only what changes. All of it applies or none does. A status change goes on the timeline " +
      "under this token's name. Checking every criterion does not change the status. Returns the task with its criteria.",
    describe: {
      task: TASK_REF,
      closedReason: "Only with status canceled. Defaults to not_planned.",
      duplicateOf: `Only with closedReason duplicate: the original. ${TASK_REF}`,
      detail:
        `Replaces the whole detail, formatting included. ${DETAIL} Refused when the old detail holds attachments, ` +
        "images embedded by URL, links whose text is not their URL, or subtask checkboxes: use appendDetail.",
      appendDetail: `Added below the detail, which stays as it is. ${DETAIL} Not together with detail.`,
      dueDate: "YYYY-MM-DD, or null to clear.",
      tags: "Replaces all tags.",
      project: "A project name from list_projects, or null to take the task out. Moving takes the new project's next number.",
      kind: "Or null to clear.",
      parent: `${TASK_REF} Or null to clear.`,
      addBlockers: `Tasks this one now waits on. ${TASK_REF}`,
      removeBlockers: `Tasks this one no longer waits on. ${TASK_REF}`,
      links: "Replaces all links: http or https URLs.",
      addCriteria: `Added at the end, unchecked. ${CRITERIA}`,
      updateCriteria:
        "Criteria to check (done: true), uncheck or reword, each by its id from get_task. The others stay as they are.",
      removeCriteria: "Ids of criteria to delete.",
    },
  }),
  tool({
    name: "delete_task",
    kind: "mutation",
    ref: internal.agentTools.delete_task,
    args: deleteTaskArgs,
    description:
      "Move a task to the trash. The owner can restore it in the app for 30 days, after which it is deleted for good.",
    describe: { task: TASK_REF },
  }),
  tool({
    name: "comment_task",
    kind: "mutation",
    ref: internal.agentTools.comment_task,
    args: commentTaskArgs,
    description: "Comment on a task, under this token's name. Returns the comment's id.",
    describe: { task: TASK_REF, body: "Plain text." },
  }),
  tool({
    name: "list_projects",
    kind: "query",
    ref: internal.agentTools.list_projects,
    args: listProjectsArgs,
    description:
      "The owner's projects by name, each with the number its next task will take. Archived projects are left out: " +
      "they take no new tasks, but `project#number` and find_tasks still reach the tasks they hold.",
  }),
];

/** A JSON-RPC error a method answers with, as opposed to a failure. */
class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

type Params = Record<string, unknown>;

const METHODS: Record<string, (ctx: ActionCtx, tokenHash: string, params: Params) => Promise<unknown>> = {
  initialize: async (_ctx, _tokenHash, params) => ({
    protocolVersion:
      typeof params.protocolVersion === "string" && PROTOCOL_VERSIONS.includes(params.protocolVersion)
        ? params.protocolVersion
        : LATEST_PROTOCOL_VERSION,
    capabilities: { tools: {} },
    serverInfo: SERVER_INFO,
  }),
  ping: async () => ({}),
  "tools/list": async () => ({
    tools: TOOLS.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: objectSchema(tool.args, tool.describe ?? {}),
    })),
  }),
  "tools/call": async (ctx, tokenHash, params) => {
    const tool = TOOLS.find((candidate) => candidate.name === params.name);
    if (tool === undefined) throw new RpcError(-32602, `Unknown tool: ${String(params.name)}`);
    const args = params.arguments ?? {};
    const problem = objectProblem(tool.args, args, "");
    if (problem !== null) return toolError(problem);
    const call = { ...(args as Params), tokenHash };
    try {
      const result =
        tool.kind === "query" ? await ctx.runQuery(tool.ref, call) : await ctx.runMutation(tool.ref, call);
      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        ...(isRecord(result) ? { structuredContent: result } : {}),
      };
    } catch (error) {
      if (error instanceof ConvexError) return toolError(typeof error.data === "string" ? error.data : error.message);
      throw error;
    }
  },
};

export const mcp = httpAction(async (ctx, request) => {
  const tokenHash = await bearerHash(request);
  if (tokenHash === null || !(await isLive(ctx, tokenHash))) {
    return rpcResponse(401, rpcError(null, -32001, "Missing, invalid or revoked API token"), {
      "WWW-Authenticate": "Bearer",
    });
  }

  let message: unknown;
  try {
    message = await request.json();
  } catch {
    return rpcResponse(400, rpcError(null, -32700, "Parse error"));
  }
  if (Array.isArray(message)) return rpcResponse(400, rpcError(null, -32600, "Batch requests are not supported"));
  if (!isRecord(message) || message.jsonrpc !== "2.0") {
    return rpcResponse(400, rpcError(null, -32600, "Invalid request"));
  }
  // A notification, or a response to a request this server never sends.
  if (!("id" in message) || typeof message.method !== "string") return new Response(null, { status: 202 });

  const id = message.id;
  const method = METHODS[message.method];
  if (method === undefined) return rpcResponse(200, rpcError(id, -32601, `Method not found: ${message.method}`));
  try {
    const result = await method(ctx, tokenHash, isRecord(message.params) ? message.params : {});
    return rpcResponse(200, { jsonrpc: "2.0", id, result });
  } catch (error) {
    if (error instanceof RpcError) return rpcResponse(200, rpcError(id, error.code, error.message));
    console.error(`MCP ${message.method} failed`, error);
    return rpcResponse(200, rpcError(id, -32603, "Internal error"));
  }
});

export const mcpMethodNotAllowed = httpAction(
  async () => new Response(null, { status: 405, headers: { Allow: "POST" } }),
);

async function bearerHash(request: Request): Promise<string | null> {
  const match = /^Bearer\s+(\S+)\s*$/i.exec(request.headers.get("Authorization") ?? "");
  return match === null ? null : await hashToken(match[1]);
}

async function isLive(ctx: ActionCtx, tokenHash: string): Promise<boolean> {
  try {
    await ctx.runQuery(internal.agentTools.whoami, { tokenHash });
    return true;
  } catch (error) {
    if (error instanceof ConvexError) return false;
    throw error;
  }
}

const toolError = (text: string) => ({ content: [{ type: "text", text }], isError: true });

const rpcError = (id: unknown, code: number, message: string) => ({ jsonrpc: "2.0", id, error: { code, message } });

function rpcResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

type JsonSchema = Record<string, unknown>;

function objectSchema(fields: PropertyValidators, describe: Record<string, string | undefined>): JsonSchema {
  const entries = Object.entries(fields) as [string, Validator<unknown, "required" | "optional", string>][];
  return {
    type: "object",
    properties: Object.fromEntries(
      entries.map(([name, validator]) => {
        const description = describe[name];
        return [name, description === undefined ? schemaOf(validator) : { ...schemaOf(validator), description }];
      }),
    ),
    required: entries.filter(([, validator]) => validator.isOptional === "required").map(([name]) => name),
    additionalProperties: false,
  };
}

function schemaOf(validator: Validator<unknown, "required" | "optional", string>): JsonSchema {
  switch (validator.kind) {
    case "string":
    case "id":
      return { type: "string" };
    case "float64":
      return { type: "number" };
    case "boolean":
      return { type: "boolean" };
    case "null":
      return { type: "null" };
    case "literal":
      return { const: validator.value };
    case "array":
      return { type: "array", items: schemaOf(validator.element) };
    case "object":
      return objectSchema(validator.fields, {});
    case "union": {
      const members = validator.members as Validator<unknown, "required", string>[];
      return members.every((member) => member.kind === "literal")
        ? { enum: members.map((member) => (member as { value: unknown }).value) }
        : { anyOf: members.map(schemaOf) };
    }
    default:
      throw new Error(`No JSON Schema for a ${validator.kind} argument`);
  }
}

/**
 * What is wrong with an agent's arguments, checked against the tool's
 * validators before the call. Convex would refuse them too, but in words
 * meant for a developer; this answer goes back to the agent as a tool error
 * it can correct.
 */
function objectProblem(fields: PropertyValidators, value: unknown, path: string): string | null {
  if (!isRecord(value)) return `${path || "arguments"} must be an object`;
  const prefix = path === "" ? "" : `${path}.`;
  for (const name of Object.keys(value)) {
    if (!(name in fields)) return `Unknown argument: ${prefix}${name}`;
  }
  for (const [name, validator] of Object.entries(fields) as [string, Validator<unknown, "required" | "optional", string>][]) {
    const field = value[name];
    if (field === undefined) {
      if (validator.isOptional === "required") return `Missing argument: ${prefix}${name}`;
      continue;
    }
    const problem = valueProblem(validator, field, `${prefix}${name}`);
    if (problem !== null) return problem;
  }
  return null;
}

function valueProblem(validator: Validator<unknown, "required" | "optional", string>, value: unknown, path: string): string | null {
  const expect = (ok: boolean, what: string) => (ok ? null : `${path} must be ${what}`);
  switch (validator.kind) {
    case "string":
    case "id":
      return expect(typeof value === "string", "a string");
    case "float64":
      return expect(typeof value === "number" && Number.isFinite(value), "a number");
    case "boolean":
      return expect(typeof value === "boolean", "a boolean");
    case "null":
      return expect(value === null, "null");
    case "literal":
      return expect(value === validator.value, JSON.stringify(validator.value));
    case "array":
      if (!Array.isArray(value)) return `${path} must be an array`;
      for (const [index, item] of value.entries()) {
        const problem = valueProblem(validator.element, item, `${path}[${index}]`);
        if (problem !== null) return problem;
      }
      return null;
    case "object":
      return objectProblem(validator.fields, value, path);
    case "union": {
      const members = validator.members as Validator<unknown, "required", string>[];
      if (members.some((member) => valueProblem(member, value, path) === null)) return null;
      return `${path} must be ${JSON.stringify(schemaOf(validator))}`;
    }
    default:
      throw new Error(`No check for a ${validator.kind} argument`);
  }
}
