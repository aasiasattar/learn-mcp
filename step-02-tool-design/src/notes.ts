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
const noteSummarySchema = z.object({
	title: z.string(),
	tag: z.enum(noteTags),
	created_at: z.string(),
});

const noteSchema = noteSummarySchema.extend({
	id: z.string(),
	body: z.string(),
});

export type Note = z.infer<typeof noteSchema>;
export type NoteSummary = Omit<Note, "body">;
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

export async function listNotes(
	limit: number,
	cursor?: string,
): Promise<{ notes: NoteSummary[]; nextCursor?: string }> {
	const page = await env.NOTES.list({ prefix: KEY_PREFIX, limit, cursor });
	const notes = page.keys.map((key) => ({
		id: key.name.slice(KEY_PREFIX.length),
		...noteSummarySchema.parse(key.metadata),
	}));
	return { notes, nextCursor: page.list_complete ? undefined : page.cursor };
}

// KV's delete doesn't say whether the key existed, so read the note first.
export async function deleteNote(id: string): Promise<Note | null> {
	const note = await getNote(id);
	if (note) await env.NOTES.delete(KEY_PREFIX + id);
	return note;
}
