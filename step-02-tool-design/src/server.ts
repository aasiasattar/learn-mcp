import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
	createNote,
	deleteNote,
	getNote,
	listNotes,
	NOTE_ID_PATTERN,
	noteTags,
} from "./notes.ts";

const noteId = z
	.string()
	.regex(
		NOTE_ID_PATTERN,
		"That isn't a note ID. Use list_notes to find the note, then send its ID exactly as shown.",
	)
	.describe(
		"The note's ID, exactly as list_notes or create_note returned it, for example 'note_8213456789012_3f9a1c2b'.",
	);

function textResult(text: string) {
	return { content: [{ type: "text" as const, text }] };
}

function errorResult(text: string) {
	return { ...textResult(text), isError: true };
}

function noteNotFound(id: string) {
	return errorResult(
		`No note has the ID '${id}'. It may have been deleted. Use list_notes to find the right ID.`,
	);
}

// Called once per request, so no request can see another request's server.
export function createServer(): McpServer {
	const server = new McpServer({
		name: "learn-mcp-step-02",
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
					.number()
					.int()
					.min(1)
					.max(50)
					.default(20)
					.describe("How many notes to return, from 1 to 50. Defaults to 20."),
				cursor: z
					.string()
					.min(1)
					.max(1000)
					.optional()
					.describe(
						"Where the next page starts. Send the cursor from the previous list_notes result, or leave it out for the newest notes.",
					),
			}),
		},
		async ({ limit, cursor }) => {
			let page: Awaited<ReturnType<typeof listNotes>>;
			try {
				page = await listNotes(limit, cursor);
			} catch (error) {
				// Without a cursor, a bad cursor can't be the cause, so don't hide the error.
				if (cursor === undefined) throw error;
				console.error("list_notes failed with a cursor", error);
				return errorResult(
					"Couldn't load that page. Call list_notes again without a cursor to start from the newest notes.",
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
			return textResult([heading, ...lines, footer].join("\n"));
		},
	);

	server.registerTool(
		"get_note",
		{
			title: "Read a note",
			description:
				"Get one saved note with its full text. Use this when the user asks what a note says or needs its details. Needs the note's ID: if you don't have it, find it with list_notes.",
			inputSchema: z.object({ id: noteId }),
		},
		async ({ id }) => {
			const note = await getNote(id);
			if (!note) return noteNotFound(id);
			return textResult(
				`${note.title}\nID: ${note.id} | Tag: ${note.tag} | Created: ${note.created_at}\n\n${note.body}`,
			);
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
					.string()
					.trim()
					.min(1, "The title can't be empty or only spaces.")
					.max(100, "The title can't be longer than 100 characters.")
					.describe(
						"A short title that includes the customer or company name, for example 'Ali, Karachi Foods: wants price list'. list_notes shows only titles, so the name is how the note is found later.",
					),
				body: z
					.string()
					.trim()
					.min(1, "The note's text can't be empty or only spaces.")
					.max(4000, "The note's text can't be longer than 4,000 characters.")
					.describe("The full text of the note, up to 4,000 characters."),
				tag: z
					.enum(noteTags)
					.default("general")
					.describe(
						"What the note is about. Use 'follow_up' for something still to be done. Defaults to 'general'.",
					),
			}),
		},
		async (input) => {
			const note = await createNote(input);
			return textResult(
				`Saved the note ${JSON.stringify(note.title)} with ID ${note.id}. It can take a minute to appear in list_notes.`,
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
		},
		async ({ id }) => {
			const note = await deleteNote(id);
			if (!note) return noteNotFound(id);
			return textResult(
				`Deleted the note ${JSON.stringify(note.title)} (${note.id}). It can still appear in list_notes for about a minute.`,
			);
		},
	);

	return server;
}
