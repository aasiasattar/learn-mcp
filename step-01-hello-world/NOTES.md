# Step 01 notes: Hello World: A Minimal Remote MCP Server on Cloudflare

Live server: https://learn-mcp-step-01.aasiaforge-ai.workers.dev/mcp
Route: FDE Hackathon
Hours: in class 5 · at home 0 · total 5

## What I built and how to run it

My first remote MCP server. It runs on Cloudflare Workers and has two tools:

- `greet` takes a name and returns a friendly greeting.
- `get_time` takes an optional timezone, such as `Asia/Karachi`, and returns the current time. Without a timezone, it uses UTC.

How a request works: Claude or ChatGPT (the client) sends a request to `/mcp`. The handler in `src/index.ts` is created once. For every request it calls `createServer()` in `src/server.ts`, which builds a new `McpServer`. No user's data is kept between requests, so the server is stateless.

Run these commands in `step-01-hello-world/`:

| Command | What it does |
| --- | --- |
| `npm install` | Installs the packages |
| `npm run dev` | Runs the server on my laptop, at `http://localhost:5173/mcp` |
| `npm run typecheck` | Checks the TypeScript types |
| `npm test` | Runs the 4 tests |
| `npx cf auth login`, then `npm run deploy` | Signs in to Cloudflare and deploys the server |

To inspect it, run `npx @modelcontextprotocol/inspector` and connect to the `/mcp` URL with Streamable HTTP.

## My decisions

- **Clearer error messages.** I sent three spaces as the name, and the error was "Too small: expected string to have >=1 characters". It didn't say how to fix the problem. I had a custom message added for a blank name and for a blank timezone, with a test for each, and then deployed again. `claude-5-blank-name.png` shows the old message.
- **Temporary files on D:.** Claude's plan used a temporary folder for the scaffold. I asked for it on D:, because my C: drive is low on space.
- **A professional URL.** I changed my workers.dev subdomain to `aasiaforge-ai` before the first deploy.
- **Less access for the Cloudflare CLI.** I left its two API token permissions off when I signed in.

## What I tested

| Test | Result |
| --- | --- |
| 20 `greet` calls at the same time (Vitest) | Every reply had its own name |
| The same kind of test with one shared `McpServer` (an experiment, now deleted) | Only 1 of 20 was correct and 19 failed with HTTP 500. Three calls made one by one all worked, so testing by hand would not show this bug |
| Wrong timezone `Lahore` in Claude | Claude read the error and tried again with `Asia/Karachi` (`claude-3-error-retry.png`) |
| Two tools from one message in Claude | Claude called `greet` and `get_time` (`claude-4-two-tools.png`) |
| ChatGPT | My first prompt got a greeting in ChatGPT's own words, with no tool call that I could see. I then asked for the exact text from both tools, and it returned my server's real output (`chatgpt.png` shows `greet`, `chatgpt-2.png` shows both tools) |

## Practice

Not done yet. I will answer the questions on my own first and then add my line here.

## Reflection

- What I learned: I learned the difference between an MCP server, an MCP client and a tool, and what the handler does. I used Streamable HTTP and the MCP Inspector, ran many tests, and deployed to Cloudflare for the first time.
- What was hard, and how I got past it: Before this step I was confused about how an MCP server is built and, most of all, how it connects to AI apps like Claude and ChatGPT. It became much clearer when I built one and connected it to both. It felt like watching the teaser of a film, and now I want to see the rest.
- What I will learn next on my own: I want to keep improving this server in the next steps and finish the full hackathon as soon as I can.
