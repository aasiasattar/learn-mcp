import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

// Called once per request, so no request can see another request's server.
export function createServer(): McpServer {
	const server = new McpServer({
		name: "learn-mcp-step-02",
		version: "1.0.0",
	});

	server.registerTool(
		"greet",
		{
			title: "Greet someone",
			description:
				"Return a friendly greeting for one person. Use this when the user asks to greet, welcome or say hello to someone by name.",
			inputSchema: z.object({
				name: z
					.string()
					.trim()
					.min(
						1,
						"The name can't be empty or only spaces. Send a name, for example 'Ayesha'.",
					)
					.max(100)
					.describe("The name of the person to greet, for example 'Ayesha'."),
			}),
			outputSchema: z.object({ greeting: z.string() }),
			annotations: { readOnlyHint: true, openWorldHint: false },
		},
		async ({ name }) => {
			const greeting = `Hello, ${name}! Welcome, it's great to have you here.`;
			return {
				content: [{ type: "text", text: greeting }],
				structuredContent: { greeting },
			};
		},
	);

	server.registerTool(
		"get_time",
		{
			title: "Get the current time",
			description:
				"Return the current date and time in one timezone. Use this when the user asks what time or date it is, now, in a place. For a city, pass the matching IANA timezone, for example 'Asia/Karachi' for Lahore. Without a timezone, the time is in UTC.",
			inputSchema: z.object({
				timezone: z
					.string()
					.trim()
					.min(
						1,
						"The timezone can't be empty or only spaces. Use an IANA name such as 'Asia/Karachi', or leave it out for UTC.",
					)
					.max(64)
					.optional()
					.describe(
						"IANA timezone name, for example 'Asia/Karachi' or 'Europe/London'. Defaults to 'UTC'.",
					),
			}),
			outputSchema: z.object({
				timezone: z.string().describe("The timezone used for local_time."),
				local_time: z.string().describe("Date and time in that timezone."),
				utc_time: z.string().describe("The same moment in UTC, as ISO 8601."),
			}),
			// Not idempotent: the answer changes from one call to the next.
			annotations: {
				readOnlyHint: true,
				idempotentHint: false,
				openWorldHint: false,
			},
		},
		async ({ timezone = "UTC" }) => {
			let formatter: Intl.DateTimeFormat;
			try {
				formatter = new Intl.DateTimeFormat("en-GB", {
					dateStyle: "full",
					timeStyle: "long",
					timeZone: timezone,
				});
			} catch {
				// Intl throws on an unknown timezone. Say how to fix it, so the model can retry.
				return {
					isError: true,
					content: [
						{
							type: "text",
							text: `Unknown timezone '${timezone}'. Use an IANA name such as 'Asia/Karachi' or 'Europe/London', or leave it out for UTC.`,
						},
					],
				};
			}

			const now = new Date();
			const local_time = formatter.format(now);
			return {
				content: [
					{ type: "text", text: `The time in ${timezone} is ${local_time}.` },
				],
				structuredContent: {
					timezone,
					local_time,
					utc_time: now.toISOString(),
				},
			};
		},
	);

	return server;
}
