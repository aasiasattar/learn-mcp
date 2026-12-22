import { exports } from "cloudflare:workers";
import { expect, it } from "vitest";

const PROTOCOL_VERSION = "2026-07-28";

// Only the parts of the reply that these tests check.
type ToolReply = {
	id: number;
	result: {
		content: { type: string; text: string }[];
		structuredContent?: Record<string, string>;
		isError?: boolean;
	};
};

// Sends one tools/call request to the Worker, as an MCP client would.
// There is no handshake: each request carries its own version and capabilities.
async function callTool(
	id: number,
	tool: "greet" | "get_time",
	args: Record<string, string>,
): Promise<ToolReply> {
	const response = await exports.default.fetch("http://localhost/mcp", {
		method: "POST",
		headers: {
			// Real clients always send Host. A request built in a test doesn't, and
			// the handler refuses localhost requests without it (DNS rebinding).
			Host: "localhost",
			"Content-Type": "application/json",
			Accept: "application/json, text/event-stream",
			"MCP-Protocol-Version": PROTOCOL_VERSION,
			"Mcp-Method": "tools/call",
			"Mcp-Name": tool,
		},
		body: JSON.stringify({
			jsonrpc: "2.0",
			id,
			method: "tools/call",
			params: {
				name: tool,
				arguments: args,
				_meta: {
					"io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
					"io.modelcontextprotocol/clientInfo": { name: "test", version: "1.0.0" },
					"io.modelcontextprotocol/clientCapabilities": {},
				},
			},
		}),
	});
	expect(response.status).toBe(200);
	return response.json<ToolReply>();
}

it("serves only /mcp", async () => {
	const response = await exports.default.fetch("http://localhost/");
	expect(response.status).toBe(404);
});

it("explains how to fix a name that is only spaces", async () => {
	const reply = await callTool(1, "greet", { name: "   " });
	expect(reply.result.isError).toBe(true);
	expect(reply.result.content[0]?.text).toContain(
		"The name can't be empty or only spaces. Send a name, for example 'Ayesha'.",
	);
});

it("explains how to fix a timezone that is only spaces", async () => {
	const reply = await callTool(1, "get_time", { timezone: "   " });
	expect(reply.result.isError).toBe(true);
	expect(reply.result.content[0]?.text).toContain(
		"The timezone can't be empty or only spaces. Use an IANA name such as 'Asia/Karachi', or leave it out for UTC.",
	);
});

it("gives each of 20 concurrent greet calls its own name", async () => {
	// Padded numbers, so that no name is part of another (User-01, not User-1).
	const names = Array.from(
		{ length: 20 },
		(_, i) => `User-${String(i + 1).padStart(2, "0")}`,
	);

	// Promise.all starts every request before waiting for any reply.
	const replies = await Promise.all(
		names.map((name, i) => callTool(i, "greet", { name })),
	);

	expect(replies).toHaveLength(20);
	replies.forEach((reply, i) => {
		const expected = `Hello, ${names[i]}! Welcome, it's great to have you here.`;
		expect(reply.id).toBe(i);
		expect(reply.result.content).toEqual([{ type: "text", text: expected }]);
		expect(reply.result.structuredContent).toEqual({ greeting: expected });
	});
});
