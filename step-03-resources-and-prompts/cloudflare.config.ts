import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "learn-mcp-step-03",
		// Today's date in UTC when this step was created. Node.js compatibility is
		// on by default from 2026-08-04, so no nodejs_compat flag is needed.
		compatibilityDate: "2026-12-26",
		entrypoint,
		env: {
			NOTES: bindings.kv({ id: "f2161c1e2fd14289a089845eed9f4534" }),
		},
		observability: {
			enabled: true,
			logs: { enabled: true },
		},
	},
});
