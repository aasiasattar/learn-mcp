# Step 02 notes: Designing Good Tools

Live server: https://learn-mcp-step-02.aasiaforge-ai.workers.dev/mcp
Route: FDE Hackathon
Hours: in class 8 · at home 0 · total 8

## What I built and how to run it

A small notes server for Stockroom's sales reps. A rep tells Claude or ChatGPT what a customer said, and the model saves it as a note. The server has four tools:

- `create_note` saves a new note with a title, a body and a tag. The server makes the ID and the date.
- `list_notes` shows the ID, title, tag and date of each note, newest first, one page at a time.
- `get_note` returns the full text of one note.
- `delete_note` permanently deletes one note.

The notes are stored in Cloudflare Workers KV, not in the server's memory. Cloudflare can run many copies of the server, and a note kept in one copy's memory would be missing in another.

Run these commands in `step-02-tool-design/`:

| Command | What it does |
| --- | --- |
| `npm install` | Installs the packages |
| `npm run dev` | Runs the server on my laptop, at `http://localhost:5173/mcp` |
| `npm run typecheck` | Checks the TypeScript types |
| `npm test` | Runs the 41 tests |
| `npx cf auth login`, then `npm run deploy` | Signs in to Cloudflare and deploys the server |

## My decisions

- **The server makes the ID.** If the user chose a name like "ali-note", two customers called Ali could be mixed up and the wrong note could be deleted.
- **`list_notes` leaves out the full text.** I first thought it should send only the ID. Then I saw that the model needs the title to find the right note, so it returns the ID, title, tag and date.
- **The title asks for the customer or company name**, because the list shows only titles.
- **I fixed two cursor problems that I found by hand.** The 16 automatic tests at that time did not show them:
  - A made-up cursor, `page2`, returned "No notes on this page", although a note existed. Now it returns an error that says to call `list_notes` again without a cursor.
  - An empty cursor returned "Too small: expected string to have >=1 characters". Now it returns the first page.

## Bad design and good design

`tool-comparison.md` compares `create_note` with a bad version, `process_data` (`src/bad-example.ts`). The bad tool is never registered in the server.

## What I tested

I used the same five prompts in Claude and ChatGPT, without naming any tool. The customers are made up.

| Prompt | Claude | ChatGPT |
| --- | --- | --- |
| 1. "Ali from Karachi Foods wants the price list by Friday, note it down." | `create_note` | First it made its own reminder. After I selected my server in the chat, `create_note` |
| 2. "I just met Sana from Lahore Traders... Please save this for me." | First it used its own memory. In an incognito chat, `create_note` | `create_note` |
| 3. "Which customers have I written something down about recently?" | `list_notes` | `list_notes`, and it also read the notes |
| 4. "What exactly did Sana say about the packaging?" | `list_notes`, then `get_note` | It read Sana's note |
| 5. "I've sent Ali his price list, so delete what I saved about that." | `list_notes`, `get_note`, `delete_note` | Deleted only Ali's note |

All four tools were chosen, so I did not change their names or descriptions.

**Do the apps ask before they use a tool?**

| App | What I saw |
| --- | --- |
| ChatGPT | It asked before `create_note` and `delete_note`, but not before `list_notes` and `get_note` |
| Claude, Auto mode | It did not ask, even before `delete_note` |
| Claude, Manual mode | It asked before `list_notes` and again before `delete_note` |

The hints were the same every time, but the apps behaved differently. So a hint such as `destructiveHint` tells the app about a tool. It does not protect the data.

**What I noticed:**

- Sign-in comes in step 4, so for now anyone with the URL can read or delete the notes. That is why I used made-up customers only.
- In Claude's Manual mode, the box for `delete_note` shows the note's ID but not its title.
- When a note fits two tags, the models can choose differently. For Sana, Claude chose `meeting` and ChatGPT chose `follow_up`.

**Screenshots:** `claude.png` and `chatgpt.png` show the right tool being chosen (`chatgpt.png` joins two screenshots of one chat: the permission box and the result). The `claude-*` and `chatgpt-*` files show the other prompts. The `inspector-*` files show the two cursor problems before and after the fix. `connector-hints.png` shows that Claude reads my hints.

## Reflection

- What I learned: The model does not see my code. It chooses a tool from its name, description and input schema. A unique ID also matters, because two customers can have the same name and the AI could give a wrong answer.
- What was hard, and how I got past it: The cursor confused me most. I did not understand why it is needed when there is already a limit. I kept asking and tested it myself. Now I know that the server gives the cursor, and the model sends it back to get the next page.
- What I will learn next on my own: Next I will learn resources and prompts in step 3, so a rep can attach a customer's notes to a chat. Then I will learn sign-in in step 4, so that only the right person can see or delete a note.
