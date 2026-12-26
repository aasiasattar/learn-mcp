import {
	McpServer,
	ProtocolError,
	ProtocolErrorCode,
	ResourceNotFoundError,
	ResourceTemplate,
} from "@modelcontextprotocol/server";
import { z } from "zod";
import {
	createNote,
	deleteNote,
	getNote,
	listNotes,
	type Note,
	NOTE_ID_PATTERN,
	noteSchema,
	noteSummarySchema,
	noteTags,
	readCursor,
} from "./notes.ts";

const BAD_CURSOR =
	"That cursor isn't valid. Call list_notes again without a cursor to start from the newest notes.";
const BAD_LIMIT =
	"The limit must be a whole number from 1 to 50. Leave it out to get 20 notes.";

const NOTE_URI_PREFIX = "note://";
const NOTE_MIME_TYPE = "text/plain";
const RESOURCES_PER_PAGE = 50;

const noteId = z
	.string(
		"A note ID is required, as text. Use list_notes to find the note, then send its ID exactly as shown.",
	)
	.regex(
		NOTE_ID_PATTERN,
		"That isn't a note ID. Use list_notes to find the note, then send its ID exactly as shown.",
	)
	.describe(
		"The note's ID, exactly as list_notes or create_note returned it, for example 'note_8213456789012_3f9a1c2b'.",
	);

// Hints for the host, which decides when to ask the user. They describe the
// tool but don't enforce anything. All notes tools use only our own KV, so
// openWorldHint is false on each one.
const readAnnotations = {
	readOnlyHint: true, // Only reads notes.
	destructiveHint: false, // Can't remove or overwrite anything.
	idempotentHint: true, // Reading again changes nothing.
	openWorldHint: false,
};

// The text is for people, and for clients that don't read structuredContent.
function result<T extends Record<string, unknown>>(
	text: string,
	structuredContent: T,
) {
	return { content: [{ type: "text" as const, text }], structuredContent };
}

function errorResult(text: string) {
	return { content: [{ type: "text" as const, text }], isError: true };
}

// Logs the real error for us, and tells the model only what to do next.
function storageError(tool: string, error: unknown, text: string) {
	console.error(`${tool}: storage error`, error);
	return errorResult(text);
}

function noteNotFound(id: string) {
	return errorResult(
		`No note has the ID '${id}'. It may have been deleted. Use list_notes to find the right ID.`,
	);
}

// Used by get_note and by the resource, so both show a note the same way.
function noteText(note: Note): string {
	return `${note.title}\nID: ${note.id} | Tag: ${note.tag} | Created: ${note.created_at}\n\n${note.body}`;
}

// Resources have no isError result, so they fail with a JSON-RPC error. The SDK
// sends an ordinary error's message to the client, so we never let one through.
function resourceStorageError(method: string, error: unknown, text: string) {
	console.error(`${method}: storage error`, error);
	return new ProtocolError(ProtocolErrorCode.InternalError, text);
}

function registerNoteResources(server: McpServer) {
	server.registerResource(
		"note",
		// The SDK's own list option drops the page cursor, so we list notes below.
		new ResourceTemplate(`${NOTE_URI_PREFIX}{id}`, { list: undefined }),
		{
			title: "Customer note",
			description:
				"One saved note about a customer, with its title, tag, date and full text.",
			mimeType: NOTE_MIME_TYPE,
		},
		async (uri, { id }) => {
			// An ID that we could never have made can't exist, so don't ask KV.
			if (typeof id !== "string" || !NOTE_ID_PATTERN.test(id)) {
				throw new ResourceNotFoundError(uri.href);
			}
			let note: Note | null;
			try {
				note = await getNote(id);
			} catch (error) {
				throw resourceStorageError(
					"resources/read",
					error,
					"Couldn't read that note because of a storage problem. It may still exist. Try again in a minute.",
				);
			}
			if (!note) throw new ResourceNotFoundError(uri.href);
			return {
				contents: [
					{ uri: uri.href, mimeType: NOTE_MIME_TYPE, text: noteText(note) },
				],
			};
		},
	);

	// Replaces the SDK's list handler, so it must list every resource we offer.
	// Keep it after registerResource, which refuses to run if a handler exists.
	server.server.setRequestHandler("resources/list", async ({ params }) => {
		const cursor = params?.cursor;
		const kvCursor =
			cursor === undefined ? undefined : await readCursor(cursor);
		if (kvCursor === null) {
			throw new ProtocolError(
				ProtocolErrorCode.InvalidParams,
				"That cursor isn't valid. List the resources again without a cursor.",
			);
		}

		let page: Awaited<ReturnType<typeof listNotes>>;
		try {
			page = await listNotes(RESOURCES_PER_PAGE, kvCursor);
		} catch (error) {
			throw resourceStorageError(
				"resources/list",
				error,
				"Couldn't list the notes because of a storage problem. Try again in a minute.",
			);
		}
		return {
			resources: page.notes.map((note) => ({
				uri: NOTE_URI_PREFIX + note.id,
				name: note.id,
				title: note.title,
				description: `Tag: ${note.tag} | Created: ${note.created_at}`,
				mimeType: NOTE_MIME_TYPE,
				// Notes are never edited, so the creation date is also the last change.
				annotations: { lastModified: note.created_at },
			})),
			nextCursor: page.nextCursor,
		};
	});
}

// Called once per request, so no request can see another request's server.
// notesChanged tells listening clients that the list of note resources changed.
export function createServer(notesChanged: () => void): McpServer {
	const server = new McpServer({
		name: "learn-mcp-step-03",
		version: "1.0.0",
	});

	server.registerTool(
		"list_notes",
		{
			title: "List notes",
			description:
				"List saved notes about customers, newest notes first. Use this to browse notes or to find a note's ID. Returns each note's ID, title, tag and date, not its full text: use get_note to read one. Returns one page, and says when there are more notes.",
			inputSchema: z.object({
				limit: z
					.number(BAD_LIMIT)
					.int(BAD_LIMIT)
					.min(1, BAD_LIMIT)
					.max(50, BAD_LIMIT)
					.default(20)
					.describe("How many notes to return, from 1 to 50. Defaults to 20."),
				cursor: z
					.string(BAD_CURSOR)
					.trim()
					.max(2000, BAD_CURSOR)
					.optional()
					.describe(
						"Where the next page starts. Send the cursor from the previous list_notes result, or leave it out for the newest notes.",
					),
			}),
			outputSchema: z.object({
				notes: z
					.array(noteSummarySchema)
					.describe("The notes on this page, newest first, without their full text."),
				next_cursor: z
					.string()
					.optional()
					.describe(
						"Only present when there are more notes. Send it as cursor to get the next page.",
					),
			}),
			annotations: readAnnotations,
		},
		async ({ limit, cursor }) => {
			// An empty cursor means no cursor: some models send "" for a field they don't need.
			const kvCursor = cursor ? await readCursor(cursor) : undefined;
			if (kvCursor === null) return errorResult(BAD_CURSOR);

			let page: Awaited<ReturnType<typeof listNotes>>;
			try {
				page = await listNotes(limit, kvCursor);
			} catch (error) {
				return storageError(
					"list_notes",
					error,
					"Couldn't load the notes because of a storage problem. This doesn't mean there are no notes. Try again in a minute, without a cursor.",
				);
			}

			const { notes, nextCursor } = page;
			// JSON.stringify keeps each title on one line, even if it has line breaks.
			const lines = notes.map(
				(note) =>
					`- ${note.id} | ${JSON.stringify(note.title)} | ${note.tag} | ${note.created_at}`,
			);
			const heading =
				notes.length > 0
					? `${notes.length} note(s), newest first:`
					: "No notes on this page.";
			const footer = nextCursor
				? `There are more notes. For the next page, call list_notes with cursor '${nextCursor}'.`
				: "There are no more notes.";
			return result([heading, ...lines, footer].join("\n"), {
				notes,
				next_cursor: nextCursor,
			});
		},
	);

	server.registerTool(
		"get_note",
		{
			title: "Read a note",
			description:
				"Get one saved note with its full text. Use this when the user asks what a note says or needs its details. Needs the note's ID: if you don't have it, find it with list_notes.",
			inputSchema: z.object({ id: noteId }),
			outputSchema: noteSchema,
			annotations: readAnnotations,
		},
		async ({ id }) => {
			let note: Awaited<ReturnType<typeof getNote>>;
			try {
				note = await getNote(id);
			} catch (error) {
				return storageError(
					"get_note",
					error,
					"Couldn't read that note because of a storage problem. It may still exist. Try again in a minute.",
				);
			}
			if (!note) return noteNotFound(id);
			return result(noteText(note), note);
		},
	);

	server.registerTool(
		"create_note",
		{
			title: "Create a note",
			description:
				"Save a new note about a customer. Use this when the user asks to save, add, write down or remember something, such as a call, a meeting or a follow-up. Returns the new note's ID. Doesn't change existing notes.",
			inputSchema: z.object({
				title: z
					.string(
						"A title is required, as text. Include the customer or company name, for example 'Ali, Karachi Foods: wants price list'.",
					)
					.trim()
					.min(1, "The title can't be empty or only spaces.")
					.max(100, "The title can't be longer than 100 characters.")
					.describe(
						"A short title that includes the customer or company name, for example 'Ali, Karachi Foods: wants price list'. list_notes shows only titles, so the name is how the note is found later.",
					),
				body: z
					.string(
						"A body is required, as text: the full text of the note, up to 4,000 characters.",
					)
					.trim()
					.min(1, "The note's text can't be empty or only spaces.")
					.max(4000, "The note's text can't be longer than 4,000 characters.")
					.describe("The full text of the note, up to 4,000 characters."),
				tag: z
					.enum(
						noteTags,
						`The tag must be one of: ${noteTags.join(", ")}. Leave it out to use 'general'.`,
					)
					.default("general")
					.describe(
						"What the note is about. Use 'follow_up' for something still to be done. Defaults to 'general'.",
					),
			}),
			outputSchema: noteSummarySchema,
			annotations: {
				readOnlyHint: false, // Saves a note.
				destructiveHint: false, // Only adds. Existing notes stay as they are.
				idempotentHint: false, // Calling it twice saves two notes.
				openWorldHint: false,
			},
		},
		async (input) => {
			let note: Awaited<ReturnType<typeof createNote>>;
			try {
				note = await createNote(input);
			} catch (error) {
				return storageError(
					"create_note",
					error,
					"Couldn't confirm that the note was saved because of a storage problem. Wait a minute and check list_notes before you try again, so it isn't saved twice.",
				);
			}
			notesChanged();
			const { body: _body, ...summary } = note;
			return result(
				`Saved the note ${JSON.stringify(summary.title)} with ID ${summary.id}. It can take a minute to appear in list_notes.`,
				summary,
			);
		},
	);

	server.registerTool(
		"delete_note",
		{
			title: "Delete a note",
			description:
				"Permanently delete one saved note. This can't be undone. Use this only when the user asks to delete or remove a specific note. Needs the note's ID: if you don't have it, find it with list_notes.",
			inputSchema: z.object({ id: noteId }),
			outputSchema: z.object({
				id: z.string().describe("The ID of the note that was deleted."),
				title: z.string().describe("The title of the note that was deleted."),
			}),
			annotations: {
				readOnlyHint: false, // Removes a note.
				destructiveHint: true, // The note can't be brought back.
				idempotentHint: true, // Deleting it again removes nothing more.
				openWorldHint: false,
			},
		},
		async ({ id }) => {
			let note: Awaited<ReturnType<typeof deleteNote>>;
			try {
				note = await deleteNote(id);
			} catch (error) {
				return storageError(
					"delete_note",
					error,
					"Couldn't confirm that the note was deleted because of a storage problem. It's safe to try again in a minute.",
				);
			}
			if (!note) return noteNotFound(id);
			notesChanged();
			return result(
				`Deleted the note ${JSON.stringify(note.title)} (${note.id}). It can still appear in list_notes for about a minute.`,
				{ id: note.id, title: note.title },
			);
		},
	);

	registerNoteResources(server);

	return server;
}
