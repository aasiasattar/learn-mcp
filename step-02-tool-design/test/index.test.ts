import { env, exports } from "cloudflare:workers";
import { beforeEach, expect, it } from "vitest";

const PROTOCOL_VERSION = "2026-07-28";
const MISSING_ID = "note_0000000000000_00000000";

// Only the parts of the reply that these tests check.
type ToolReply = {
	result: {
		content: { type: string; text: string }[];
		structuredContent?: Record<string, unknown>;
		isError?: boolean;
	};
};

type ListedTool = {
	name: string;
	annotations?: Record<string, boolean>;
	outputSchema?: JsonSchema;
};

type JsonSchema = {
	description?: string;
	properties?: Record<string, JsonSchema>;
	items?: JsonSchema;
};

// Sends one request to the Worker, as an MCP client would.
// There is no handshake: each request carries its own version and capabilities.
async function send<T>(
	method: string,
	params: Record<string, unknown>,
	extraHeaders: Record<string, string> = {},
): Promise<T> {
	const response = await exports.default.fetch("http://localhost/mcp", {
		method: "POST",
		headers: {
			// Real clients always send Host. A request built in a test doesn't, and
			// the handler refuses localhost requests without it (DNS rebinding).
			Host: "localhost",
			"Content-Type": "application/json",
			Accept: "application/json, text/event-stream",
			"MCP-Protocol-Version": PROTOCOL_VERSION,
			"Mcp-Method": method,
			...extraHeaders,
		},
		body: JSON.stringify({
			jsonrpc: "2.0",
			id: 1,
			method,
			params: {
				...params,
				_meta: {
					"io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
					"io.modelcontextprotocol/clientInfo": { name: "test", version: "1.0.0" },
					"io.modelcontextprotocol/clientCapabilities": {},
				},
			},
		}),
	});
	expect(response.status).toBe(200);
	return response.json<T>();
}

async function callTool(
	name: string,
	args: Record<string, unknown> = {},
): Promise<{
	text: string;
	data: Record<string, unknown> | undefined;
	isError: boolean;
}> {
	const { result } = await send<ToolReply>(
		"tools/call",
		{ name, arguments: args },
		{ "Mcp-Name": name },
	);
	return {
		text: result.content[0]?.text ?? "",
		data: result.structuredContent,
		isError: result.isError ?? false,
	};
}

async function createNote(args: Record<string, unknown>): Promise<string> {
	const reply = await callTool("create_note", args);
	expect(reply.isError).toBe(false);
	const id = reply.text.match(/note_\d{13}_[0-9a-f]{8}/)?.[0];
	if (!id) throw new Error(`No note ID in: ${reply.text}`);
	return id;
}

async function listTools(): Promise<ListedTool[]> {
	const reply = await send<{ result: { tools: ListedTool[] } }>("tools/list", {});
	return reply.result.tools;
}

// Returns the path of every field that has no description.
function undescribedFields(schema: JsonSchema, path = ""): string[] {
	const inside = schema.items ? undescribedFields(schema.items, `${path}[]`) : [];
	const fields = Object.entries(schema.properties ?? {}).flatMap(([name, field]) => {
		const here = `${path}.${name}`;
		return [...(field.description ? [] : [here]), ...undescribedFields(field, here)];
	});
	return [...inside, ...fields];
}

// Each test starts with no notes. This is a local KV, never the online one.
beforeEach(async () => {
	const { keys } = await env.NOTES.list();
	await Promise.all(keys.map((key) => env.NOTES.delete(key.name)));
});

it("serves only /mcp", async () => {
	const response = await exports.default.fetch("http://localhost/");
	expect(response.status).toBe(404);
});

it("offers exactly the four notes tools", async () => {
	expect((await listTools()).map((tool) => tool.name).sort()).toEqual([
		"create_note",
		"delete_note",
		"get_note",
		"list_notes",
	]);
});

it("creates a note and reads its full text back", async () => {
	const id = await createNote({
		title: "Ali, Karachi Foods: wants price list",
		body: "Called Ali. Send the price list on Friday.",
		tag: "call",
	});
	const { text } = await callTool("get_note", { id });
	expect(text).toContain("Ali, Karachi Foods: wants price list");
	expect(text).toContain("Called Ali. Send the price list on Friday.");
	expect(text).toContain("Tag: call");
});

it("makes its own ID, even if the caller sends one", async () => {
	const id = await createNote({ id: MISSING_ID, title: "Sana", body: "Hi" });
	expect(id).not.toBe(MISSING_ID);
	expect((await callTool("get_note", { id })).text).toContain("Tag: general");
});

it("lists the ID, title, tag and date, but never the full text", async () => {
	const id = await createNote({
		title: "Sana, Lahore Traders",
		body: "SECRET-BODY-TEXT",
		tag: "meeting",
	});
	const { text } = await callTool("list_notes");
	expect(text).toMatch(
		new RegExp(`${id} \\| "Sana, Lahore Traders" \\| meeting \\| \\d{4}-\\d{2}-\\d{2}T`),
	);
	expect(text).toContain("There are no more notes.");
	expect(text).not.toContain("SECRET-BODY-TEXT");
});

it("lists newest notes first, one page at a time", async () => {
	for (const title of ["Oldest", "Middle", "Newest"]) {
		await createNote({ title, body: "Text" });
		// A gap, so that no two notes share a millisecond.
		await new Promise((resolve) => setTimeout(resolve, 5));
	}

	const first = await callTool("list_notes", { limit: 2 });
	expect(first.text.match(/Oldest|Middle|Newest/g)).toEqual(["Newest", "Middle"]);
	const cursor = first.text.match(/cursor '([^']+)'/)?.[1];
	expect(cursor).toBeDefined();

	const second = await callTool("list_notes", { limit: 2, cursor });
	expect(second.text.match(/Oldest|Middle|Newest/g)).toEqual(["Oldest"]);
	expect(second.text).toContain("There are no more notes.");
});

it("deletes only the note it is given", async () => {
	const gone = await createNote({ title: "Delete me", body: "Text" });
	const kept = await createNote({ title: "Keep me", body: "Text" });

	expect((await callTool("delete_note", { id: gone })).text).toContain("Delete me");

	expect((await callTool("get_note", { id: gone })).isError).toBe(true);
	expect((await callTool("get_note", { id: kept })).isError).toBe(false);
});

it.each(["get_note", "delete_note"])(
	"%s points to list_notes when the ID is unknown or malformed",
	async (tool) => {
		for (const id of [MISSING_ID, "Ali"]) {
			const reply = await callTool(tool, { id });
			expect(reply.isError).toBe(true);
			expect(reply.text).toContain("list_notes");
		}
	},
);

it.each([
	["a blank title", "create_note", { title: "   ", body: "Text" }],
	["a title over 100 characters", "create_note", { title: "a".repeat(101), body: "Text" }],
	["a missing body", "create_note", { title: "Ali" }],
	["a body over 4,000 characters", "create_note", { title: "Ali", body: "a".repeat(4001) }],
	["an unknown tag", "create_note", { title: "Ali", body: "Text", tag: "urgent" }],
	["a limit over 50", "list_notes", { limit: 51 }],
])("refuses %s", async (_case, tool, args) => {
	expect((await callTool(tool, args)).isError).toBe(true);
	expect((await env.NOTES.list()).keys).toHaveLength(0);
});

it("accepts a title and body at their exact limits", async () => {
	// Urdu letters take more bytes, so this also checks KV's 1,024-byte metadata limit.
	await createNote({ title: "ع".repeat(100), body: "ع".repeat(4000) });
});

it("sets all four hints on every tool", async () => {
	const hints = Object.fromEntries(
		(await listTools()).map((tool) => [tool.name, tool.annotations]),
	);
	const read = {
		readOnlyHint: true,
		destructiveHint: false,
		idempotentHint: true,
		openWorldHint: false,
	};
	expect(hints).toEqual({
		list_notes: read,
		get_note: read,
		create_note: {
			readOnlyHint: false,
			destructiveHint: false,
			idempotentHint: false,
			openWorldHint: false,
		},
		delete_note: {
			readOnlyHint: false,
			destructiveHint: true,
			idempotentHint: true,
			openWorldHint: false,
		},
	});
});

it("describes every output field of every tool", async () => {
	for (const { name, outputSchema } of await listTools()) {
		expect(Object.keys(outputSchema?.properties ?? {}), name).not.toHaveLength(0);
		expect(undescribedFields(outputSchema ?? {}), name).toEqual([]);
	}
});

it("returns structured content from every tool", async () => {
	const title = "Ali, Karachi Foods: wants price list";
	const created = await callTool("create_note", { title, body: "Friday.", tag: "call" });
	const summary = {
		id: expect.stringMatching(/^note_\d{13}_[0-9a-f]{8}$/),
		title,
		tag: "call",
		created_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/),
	};
	// toEqual also fails on extra fields, so the full text can't slip in.
	expect(created.data).toEqual(summary);
	const id = created.data?.id;

	expect((await callTool("list_notes")).data).toEqual({ notes: [created.data] });
	expect((await callTool("get_note", { id })).data).toEqual({
		...created.data,
		body: "Friday.",
	});
	expect((await callTool("delete_note", { id })).data).toEqual({ id, title });
	expect((await callTool("list_notes")).data).toEqual({ notes: [] });
});

it("returns next_cursor only when there are more notes", async () => {
	const ids = [
		await createNote({ title: "One", body: "Text" }),
		await createNote({ title: "Two", body: "Text" }),
	];

	const first = await callTool("list_notes", { limit: 1 });
	expect(first.data?.next_cursor).toEqual(expect.any(String));

	const second = await callTool("list_notes", {
		limit: 1,
		cursor: first.data?.next_cursor,
	});
	expect(second.data).not.toHaveProperty("next_cursor");

	const seen = [first, second].flatMap((page) => page.data?.notes as { id: string }[]);
	expect(seen.map((note) => note.id).sort()).toEqual(ids.sort());
});
