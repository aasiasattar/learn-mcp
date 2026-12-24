import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "learn-mcp-step-02",
		// Today's date in UTC when this step was created. Node.js compatibility is
		// on by default from 2026-08-04, so no nodejs_compat flag is needed.
		compatibilityDate: "2026-12-23",
		entrypoint,
		env: {
			NOTES: bindings.kv({ id: "14caa7bf75744fd09de07f89a207e29c" }),
		},
		observability: {
			enabled: true,
			logs: { enabled: true },
		},
	},
});
