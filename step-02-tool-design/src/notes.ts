import { env } from "cloudflare:workers";
import { z } from "zod";

export const noteTags = [
	"call",
	"meeting",
	"order",
	"follow_up",
	"general",
] as const;

// What list_notes shows. KV keeps it as metadata beside each key, so listing
// never has to load the full text.
const noteMetadataSchema = z.object({
	title: z.string().describe("The note's title."),
	tag: z.enum(noteTags).describe("What the note is about."),
	created_at: z
		.string()
		.describe("When the note was created, in UTC, as ISO 8601."),
});

// These two also describe the tools' structured output, so the stored notes,
// the TypeScript types and what the model is told can't drift apart.
export const noteSummarySchema = noteMetadataSchema.extend({
	id: z
		.string()
		.describe("The note's ID. Send it to get_note or delete_note."),
});

export const noteSchema = noteSummarySchema.extend({
	body: z.string().describe("The full text of the note."),
});

export type Note = z.infer<typeof noteSchema>;
export type NoteSummary = z.infer<typeof noteSummarySchema>;
export type NewNote = Pick<Note, "title" | "body" | "tag">;

export const NOTE_ID_PATTERN = /^note_\d{13}_[0-9a-f]{8}$/;

const KEY_PREFIX = "note:";
const MAX_TIME = 9_999_999_999_999;

// KV sorts keys alphabetically. Counting down from a fixed maximum makes newer
// notes sort first. The random part separates notes from the same millisecond.
function newNoteId(now: number): string {
	const countdown = String(MAX_TIME - now).padStart(13, "0");
	return `note_${countdown}_${crypto.randomUUID().slice(0, 8)}`;
}

export async function createNote(input: NewNote): Promise<Note> {
	const now = Date.now();
	const summary = {
		title: input.title,
		tag: input.tag,
		created_at: new Date(now).toISOString(),
	};
	const note: Note = { id: newNoteId(now), ...summary, body: input.body };
	await env.NOTES.put(KEY_PREFIX + note.id, JSON.stringify(note), {
		metadata: summary,
	});
	return note;
}

export async function getNote(id: string): Promise<Note | null> {
	const stored = await env.NOTES.get(KEY_PREFIX + id, "json");
	return stored === null ? null : noteSchema.parse(stored);
}

async function checkCode(kvCursor: string): Promise<string> {
	const hash = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(kvCursor),
	);
	return Array.from(new Uint8Array(hash).slice(0, 4), (byte) =>
		byte.toString(16).padStart(2, "0"),
	).join("");
}

// Our cursor is "<check code>.<KV's cursor>". KV may answer a made-up cursor
// with an empty page, and the model would then believe there are no notes. The
// code lets us spot a made-up, cut-short or altered cursor before we ask KV.
// It is not a security feature: anyone who reads this code can make a valid one.
async function toCursor(kvCursor: string): Promise<string> {
	return `${await checkCode(kvCursor)}.${kvCursor}`;
}

// Returns KV's own cursor, or null if this isn't a cursor that we made.
export async function readCursor(cursor: string): Promise<string | null> {
	const dot = cursor.indexOf(".");
	const kvCursor = cursor.slice(dot + 1);
	if (dot === -1 || kvCursor === "") return null;
	return cursor.slice(0, dot) === (await checkCode(kvCursor)) ? kvCursor : null;
}

// kvCursor comes from readCursor, never straight from the caller.
export async function listNotes(
	limit: number,
	kvCursor?: string,
): Promise<{ notes: NoteSummary[]; nextCursor?: string }> {
	const page = await env.NOTES.list({
		prefix: KEY_PREFIX,
		limit,
		cursor: kvCursor,
	});
	const notes = page.keys.map((key) => ({
		id: key.name.slice(KEY_PREFIX.length),
		...noteMetadataSchema.parse(key.metadata),
	}));
	return {
		notes,
		nextCursor: page.list_complete ? undefined : await toCursor(page.cursor),
	};
}

// KV's delete doesn't say whether the key existed, so read the note first.
export async function deleteNote(id: string): Promise<Note | null> {
	const note = await getNote(id);
	if (note) await env.NOTES.delete(KEY_PREFIX + id);
	return note;
}
