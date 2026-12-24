# One tool, two designs: `process_data` and `create_note`

Both tools save a note. `process_data` is badly designed on purpose and is never registered in the server (`src/bad-example.ts`). `create_note` is the real tool (`src/server.ts`).

The model never sees our code. It chooses a tool and fills in its inputs using only the name, the description and the schema.

## What each tool offers

| | Bad: `process_data` | Good: `create_note` |
| --- | --- | --- |
| **Name** | Could mean anything | Says what it does, in words a user might say |
| **Description** | None | Says what it does, when to use it and what it returns |
| **Inputs** | `data` and `type`, both free text | `title`, `body` and `tag`, each described and limited |
| **Tag** | Any word | One of five values |
| **Hints for the app** | None | Tell Claude or ChatGPT that it adds data and deletes nothing |
| **Result** | `ok` | The new note's ID, title, tag and date |

## One request, traced through both

> "Ali from Karachi Foods wants the price list by Friday, note it down"

This shows what each design allows. It is not a recording of a real chat.

| Step | `process_data` | `create_note` |
| --- | --- | --- |
| **1. Choose the tool** | Nothing links "note it down" to this name. The model has to guess, or may answer without saving anything. | The name says "note", and the description says to use it when the user asks to "write down" something. |
| **2. Fill in the inputs** | The model could send `data: "price list Friday"`. Ali and Karachi Foods are lost, and the schema accepts it. | The `title` field asks for the customer or company name, so the model is guided to "Ali, Karachi Foods: wants price list". The Friday deadline goes in `body`, and `follow_up` is a listed tag. |
| **3. Check the inputs** | Almost any text passes, even an empty `data`. | A blank title or an unknown tag is refused, with a message that says how to fix it. |
| **4. Use the result** | `ok` gives no ID, so the model can't open or delete the note later. | The ID works in `get_note` and `delete_note`. |
| **5. Find it next week** | `list_notes` would never show it. | `list_notes` shows the title, with Ali's name in it. |

## Why we expect the good version to be called correctly more often

- **Less guessing:** the name and description match the user's words.
- **Fewer wrong inputs:** the schema shows what is allowed and refuses the rest.
- **Easier recovery:** an error tells the model what to change.

## What we have not shown

We have not measured this. We never ran `process_data` with a model, so we can't say how often either tool is called correctly. The good design has limits too: the schema can't check that the title really has a customer's name in it, and the deadline is only text in the note. We will try `create_note` with real prompts in Claude and ChatGPT after we deploy.
