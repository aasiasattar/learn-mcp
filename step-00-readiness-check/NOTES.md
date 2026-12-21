# Step 00 notes: Are You Ready? Readiness Check

Route: FDE Hackathon
Hours: in class 12 . at home 1 . total 13

## What I built and how to run it

My fork, `aasiasattar/learn-mcp`, cloned to `D:\hackathons\learn-mcp` with GitHub Desktop and synced with upstream, and a Claude project with the "never commit or push" rule.

Tool versions:

- Node.js v24.23.0
- npm 11.21.3
- Git 2.51.2
- cf 1.1.0 (via npx, npm cache on D:)
- Python 3.14.0

## Readiness checks

| Check | Passed? | What I read |
| --- | --- | --- |
| 1. Git and GitHub | Yes (this commit, tag and push) | Synced my fork and read diffs in GitHub Desktop |
| 2. The terminal | Yes, first try | - |
| 3. Reading TypeScript | Yes, second try | Learned zod schemas, safeParse, async/await and res.ok with my AI mentor |
| 4. HTTP, JSON and APIs | Yes, second try | Request and response parts, status codes; used Select-String to find a JSON field |
| 5. SQL basics | Yes, second try | JOIN, WHERE before GROUP BY, SUM, primary and foreign keys |
| 6. Keeping secrets safe | Yes, second try | .dev.vars, cf workers secrets update, rotate a leaked key first |
| 7. Working with Claude | Yes, first try | Plan first, approved each command, used /build-mcp-server, checked my real permissions |

## Bootcamp skills

work-checker and practice-questions are on my Claude account. Self-tests in Claude chat (Linux): practice-questions 29/29 and work-checker 38/38 passed. On my Windows laptop: work-checker 35/38 and practice-questions crashed, because of Windows bugs in the skills (npm.cmd, UTF-8 encoding, forward-slash paths). I will report them as an issue.

## My decisions

- Removed broad allow rules (`powershell:*`, `wsl:*`, `bash`, `curl:*`) from my user settings.
- Added project deny rules for git commit, git push and secrets, and ask rules for deploys.
- Kept the npm cache on D:.

## Reflection

- What I learned: I learned how to fork a GitHub repo, and now I really understand the difference between upstream and origin. I also learned how to sync my fork, and then fetch and pull the changes to my laptop.
- What was hard, and how I got past it: Some things were hard for me, like the Cloudflare CLI (cf), Wrangler, npm and npx, because I used them for the first time. I got past it by asking my AI mentor to explain each command and by reading the output carefully, for example when `npx cf --version` showed npm's version instead of cf's.
- What I will learn next on my own: In each next step, I will first try to understand it on my own. If I need help, I will ask Claude, because Claude is my mentor when I build something new that I am curious about.