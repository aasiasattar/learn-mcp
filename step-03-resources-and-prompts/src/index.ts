import { createMcpHandler } from "agents/mcp/server";
import { createServer } from "./server.ts";

// Created once, when the Worker starts. It holds no request data: it calls
// createServer for every request to get a fresh MCP server. The notifier belongs
// to the handler, because it must reach streams that other requests opened.
const handler = createMcpHandler(
	() => createServer(() => handler.notify.resourcesChanged()),
	{ route: "/mcp" },
);

export default {
	fetch(request, env, ctx) {
		return handler(request, env, ctx);
	},
} satisfies ExportedHandler;
