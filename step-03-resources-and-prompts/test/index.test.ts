import { createExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import worker from "../src/index.ts";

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

type TestRequest = Request<unknown, IncomingRequestCfProperties>;

// Normally each request reaches the Worker as its own request, as it does online.
const asOwnRequest = (request: TestRequest) => exports.default.fetch(request);

// Calls the Worker inside the test's own request. Only the notification test
// needs this: in tests, the Workers runtime won't let one request wake a stream
// reader that belongs to another. Over real HTTP it does, so check that by hand.
const insideTest = (request: TestRequest) =>
	worker.fetch(request, env, createExecutionContext());

let sendToWorker: (request: TestRequest) => Promise<Response> = asOwnRequest;

// Sends one request to the Worker, as an MCP client would.
// There is no handshake: each request carries its own version and capabilities.
async function post(
	method: string,
	params: Record<string, unknown>,
	extraHeaders: Record<string, string> = {},
): Promise<Response> {
	const request = new Request<unknown, IncomingRequestCfProperties>("http://localhost/mcp", {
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
	const response = await sendToWorker(request);
	expect(response.status).toBe(200);
	return response;
}

async function send<T>(
	method: string,
	params: Record<string, unknown>,
	extraHeaders: Record<string, string> = {},
): Promise<T> {
	return (await post(method, params, extraHeaders)).json<T>();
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

afterEach(() => {
	sendToWorker = asOwnRequest;
	vi.restoreAllMocks();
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

const BAD_CURSOR =
	"That cursor isn't valid. Call list_notes again without a cursor to start from the newest notes.";

it("refuses a cursor it didn't make, before asking KV", async () => {
	await createNote({ title: "One", body: "Text" });
	await createNote({ title: "Two", body: "Text" });
	const first = await callTool("list_notes", { limit: 1 });
	const real = String(first.data?.next_cursor);
	const altered = real.slice(0, -1) + (real.endsWith("A") ? "B" : "A");

	const list = vi.spyOn(env.NOTES, "list");
	for (const cursor of [
		"page2",
		".",
		"00000000.page2",
		real.slice(0, -1), // cut short
		real.slice(real.indexOf(".") + 1), // KV's cursor without our check code
		altered,
	]) {
		const reply = await callTool("list_notes", { cursor });
		expect(reply.isError, cursor).toBe(true);
		expect(reply.text).toBe(BAD_CURSOR);
	}
	expect(list).not.toHaveBeenCalled();

	// The same spy does see a real cursor, so the check above means something.
	expect((await callTool("list_notes", { cursor: real })).isError).toBe(false);
	expect(list).toHaveBeenCalledOnce();
});

it.each(["", "   "])("treats the empty cursor '%s' as no cursor", async (cursor) => {
	await createNote({ title: "One", body: "Text" });
	const reply = await callTool("list_notes", { cursor });
	expect(reply.isError).toBe(false);
	expect(reply.data).toEqual((await callTool("list_notes")).data);
	expect(reply.data?.notes).toHaveLength(1);
});

const BAD_LIMIT =
	"The limit must be a whole number from 1 to 50. Leave it out to get 20 notes.";
const NEEDS_ID =
	"A note ID is required, as text. Use list_notes to find the note, then send its ID exactly as shown.";
const NEEDS_TITLE =
	"A title is required, as text. Include the customer or company name, for example 'Ali, Karachi Foods: wants price list'.";
const NEEDS_BODY =
	"A body is required, as text: the full text of the note, up to 4,000 characters.";
const BAD_TAG =
	"The tag must be one of: call, meeting, order, follow_up, general. Leave it out to use 'general'.";

it.each<[string, Record<string, unknown>, string]>([
	["list_notes", { cursor: 5 }, BAD_CURSOR],
	["list_notes", { cursor: null }, BAD_CURSOR],
	["list_notes", { cursor: "a".repeat(2001) }, BAD_CURSOR],
	["list_notes", { limit: "ten" }, BAD_LIMIT],
	["list_notes", { limit: 2.5 }, BAD_LIMIT],
	["list_notes", { limit: 0 }, BAD_LIMIT],
	["list_notes", { limit: 51 }, BAD_LIMIT],
	["get_note", {}, NEEDS_ID],
	["get_note", { id: 5 }, NEEDS_ID],
	["delete_note", {}, NEEDS_ID],
	["delete_note", { id: 5 }, NEEDS_ID],
	["create_note", { body: "Text" }, NEEDS_TITLE],
	["create_note", { title: 5, body: "Text" }, NEEDS_TITLE],
	["create_note", { title: "Ali" }, NEEDS_BODY],
	["create_note", { title: "Ali", body: 5 }, NEEDS_BODY],
	["create_note", { title: "Ali", body: "Text", tag: "urgent" }, BAD_TAG],
	["create_note", { title: "Ali", body: "Text", tag: null }, BAD_TAG],
])("%s explains how to fix bad input (case %#)", async (tool, args, message) => {
	const reply = await callTool(tool, args);
	expect(reply.isError).toBe(true);
	expect(reply.text).toContain(message);
	// Zod's default messages start with one of these.
	expect(reply.text).not.toMatch(/Invalid input|Invalid option|Too small|Too big/);
});

it("hides storage errors from the model, but logs them", async () => {
	const failure = new Error("internal KV detail");
	vi.spyOn(env.NOTES, "list").mockRejectedValue(failure);
	vi.spyOn(env.NOTES, "get").mockRejectedValue(failure);
	vi.spyOn(env.NOTES, "put").mockRejectedValue(failure);
	const log = vi.spyOn(console, "error").mockImplementation(() => {});

	const expected: [string, Record<string, unknown>, string][] = [
		[
			"list_notes",
			{},
			"Couldn't load the notes because of a storage problem. This doesn't mean there are no notes. Try again in a minute, without a cursor.",
		],
		[
			"get_note",
			{ id: MISSING_ID },
			"Couldn't read that note because of a storage problem. It may still exist. Try again in a minute.",
		],
		[
			"create_note",
			{ title: "Ali", body: "Text" },
			"Couldn't confirm that the note was saved because of a storage problem. Wait a minute and check list_notes before you try again, so it isn't saved twice.",
		],
		[
			"delete_note",
			{ id: MISSING_ID },
			"Couldn't confirm that the note was deleted because of a storage problem. It's safe to try again in a minute.",
		],
	];
	for (const [tool, args, message] of expected) {
		const reply = await callTool(tool, args);
		expect(reply.isError, tool).toBe(true);
		expect(reply.text).toBe(message);
		expect(log).toHaveBeenLastCalledWith(`${tool}: storage error`, failure);
	}
});

type RpcError = { code: number; message: string; data?: { uri?: string } };

type ResourceList = {
	result?: {
		resources: { uri: string; name: string; title?: string; description?: string }[];
		nextCursor?: string;
	};
	error?: RpcError;
};

type ResourceRead = {
	result?: { contents: { uri: string; mimeType?: string; text?: string }[] };
	error?: RpcError;
};

function listResources(cursor?: string): Promise<ResourceList> {
	return send("resources/list", cursor === undefined ? {} : { cursor });
}

function readResource(uri: string): Promise<ResourceRead> {
	return send("resources/read", { uri }, { "Mcp-Name": uri });
}

it("offers one resource template for notes", async () => {
	const reply = await send<{
		result: { resourceTemplates: { uriTemplate: string }[] };
	}>("resources/templates/list", {});
	expect(reply.result.resourceTemplates.map((t) => t.uriTemplate)).toEqual([
		"note://{id}",
	]);
});

it("lists a note as a resource, and reads it back by its URI", async () => {
	const id = await createNote({
		title: "Ali, Karachi Foods: wants price list",
		body: "SECRET-BODY-TEXT",
		tag: "call",
	});
	const uri = `note://${id}`;

	const list = await listResources();
	expect(list.result?.resources).toEqual([
		expect.objectContaining({
			uri,
			title: "Ali, Karachi Foods: wants price list",
			description: expect.stringContaining("Tag: call"),
		}),
	]);
	expect(list.result).not.toHaveProperty("nextCursor");
	expect(JSON.stringify(list)).not.toContain("SECRET-BODY-TEXT");

	const read = await readResource(uri);
	// The same text as get_note, so a note looks the same both ways.
	const { text } = await callTool("get_note", { id });
	expect(text).toContain("SECRET-BODY-TEXT");
	expect(read.result?.contents).toEqual([{ uri, mimeType: "text/plain", text }]);
});

it("lists many notes in pages of 50", async () => {
	const ids = await Promise.all(
		Array.from({ length: 51 }, (_, i) => createNote({ title: `Note ${i}`, body: "Text" })),
	);

	const first = await listResources();
	expect(first.result?.resources).toHaveLength(50);
	expect(first.result?.nextCursor).toEqual(expect.any(String));

	const second = await listResources(first.result?.nextCursor);
	expect(second.result?.resources).toHaveLength(1);
	expect(second.result).not.toHaveProperty("nextCursor");

	const seen = [first, second].flatMap((page) => page.result?.resources ?? []);
	expect(seen.map((r) => r.uri).sort()).toEqual(ids.map((id) => `note://${id}`).sort());
});

it.each(["page2", "", "00000000.page2"])(
	"refuses the resource cursor '%s', which it didn't make",
	async (cursor) => {
		const { error } = await listResources(cursor);
		expect(error?.code).toBe(-32602);
		expect(error?.message).toContain("cursor");
	},
);

it("says a missing, malformed or deleted note resource is not found", async () => {
	const deleted = await createNote({ title: "Delete me", body: "Text" });
	await callTool("delete_note", { id: deleted });

	for (const id of [MISSING_ID, "Ali", deleted]) {
		const uri = `note://${id}`;
		const reply = await readResource(uri);
		// Never an empty result: a client couldn't tell it from an empty note.
		expect(reply.result, uri).toBeUndefined();
		expect(reply.error, uri).toMatchObject({ code: -32602, data: { uri } });
	}
});

it("hides storage errors from resource clients, but logs them", async () => {
	const failure = new Error("internal KV detail");
	vi.spyOn(env.NOTES, "list").mockRejectedValue(failure);
	vi.spyOn(env.NOTES, "get").mockRejectedValue(failure);
	const log = vi.spyOn(console, "error").mockImplementation(() => {});

	const list = await listResources();
	expect(list.error?.code).toBe(-32603);
	expect(list.error?.message).toContain("storage problem");
	expect(log).toHaveBeenLastCalledWith("resources/list: storage error", failure);

	const read = await readResource(`note://${MISSING_ID}`);
	expect(read.error?.code).toBe(-32603);
	expect(read.error?.message).toContain("storage problem");
	expect(log).toHaveBeenLastCalledWith("resources/read: storage error", failure);

	expect(JSON.stringify([list, read])).not.toContain("internal KV detail");
});

// Opens a subscriptions/listen stream. next() returns the next message's method,
// or null if none arrives in time.
async function listen() {
	const response = await post("subscriptions/listen", {
		notifications: { resourcesListChanged: true },
	});
	if (!response.body) throw new Error("The stream has no body");
	const reader = response.body.getReader();
	const decoder = new TextDecoder();
	const methods: string[] = [];
	let buffer = "";
	let ended = false;
	// Reads in the background, so a wait that times out loses nothing.
	const pump = (async () => {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			buffer += decoder.decode(value, { stream: true });
			const lines = buffer.split("\n");
			buffer = lines.pop() ?? "";
			for (const line of lines) {
				if (!line.startsWith("data:")) continue;
				methods.push((JSON.parse(line.slice(5)) as { method: string }).method);
			}
		}
	})().finally(() => {
		ended = true;
	});
	return {
		async next(timeoutMs = 5000): Promise<string | null> {
			const deadline = Date.now() + timeoutMs;
			while (methods.length === 0 && !ended && Date.now() < deadline) {
				await new Promise((resolve) => setTimeout(resolve, 5));
			}
			return methods.shift() ?? null;
		},
		async close() {
			await reader.cancel();
			await pump;
		},
	};
}

it("tells listening clients when a note is created or deleted, and only then", async () => {
	const CHANGED = "notifications/resources/list_changed";
	sendToWorker = insideTest;
	const stream = await listen();
	try {
		expect(await stream.next()).toBe("notifications/subscriptions/acknowledged");

		const id = await createNote({ title: "Ali", body: "Text" });
		expect(await stream.next()).toBe(CHANGED);

		// None of these changes the list, so none may send anything.
		await callTool("get_note", { id });
		await callTool("delete_note", { id: MISSING_ID });
		await callTool("create_note", { title: "   ", body: "Text" });
		expect(await stream.next(200)).toBeNull();

		await callTool("delete_note", { id });
		expect(await stream.next()).toBe(CHANGED);
		expect(await stream.next(200)).toBeNull();
	} finally {
		await stream.close();
	}
});
