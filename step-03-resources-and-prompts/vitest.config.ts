import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
	// config: true reads cloudflare.config.ts, so tests use the Worker's real settings.
	plugins: [cloudflareTest({ config: true })],
	// The first test also starts the Workers runtime, which can pass the 5 s default.
	test: { testTimeout: 30_000 },
});
