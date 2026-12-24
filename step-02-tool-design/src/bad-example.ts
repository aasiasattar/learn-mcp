// BAD EXAMPLE: DO NOT COPY. This tool is never used: the server doesn't import
// or register it. It is create_note, badly designed on purpose, so that
// tool-comparison.md can compare it with the good version in server.ts.
import { env } from "cloudflare:workers";
import { z } from "zod";

export const badCreateNote = {
	// Vague: which data, and what does "process" do to it?
	name: "process_data",
	config: {
		// No title, description, output schema or annotations.
		inputSchema: z.object({
			// Loose: any text of any length, with nothing to say what belongs here.
			data: z.string(),
			// Loose: any word is accepted, so "call", "Call" and "phone" all pass.
			type: z.string().optional(),
		}),
	},
	handler: async ({ data, type }: { data: string; type?: string }) => {
		// Saved without the "note:" prefix, so list_notes would never show it.
		await env.NOTES.put(crypto.randomUUID(), JSON.stringify({ data, type }));
		// No ID, so the model can't read or delete what it just saved.
		return { content: [{ type: "text" as const, text: "ok" }] };
	},
};
