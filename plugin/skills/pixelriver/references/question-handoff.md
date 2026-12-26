# Question handoff: how a question waits, and when the turn may end

How a question reaches the owner decides how you wait for the answer. Go by what the tool's own description says in this
session, not by its name.

**Do this.** Find the row below. A blocking tool waits by itself. Plain text waits by ending your turn. An asynchronous
card returns at once: its answer is still owed, so take no step that needs it and end on no other final reply (next
section). Waiting for helpers has its own rule (`pixelriver guide orchestration --section "6. Waiting"`).

| How you asked | What comes back | How you wait |
|---|---|---|
| Studio interview or design review | A link and round ID on opening, then a separate reply | `pixelriver turn wait --json` (`pixelriver home --wait-for <round> --json` reads that round alone). Answer `chat` with `home --reply-to` and wait again. Only `sent` on the matching round supplies answers. Resume from `pixelriver status --json` where the host cannot wait (`pixelriver guide studio-interview`) |
| A blocking question tool (Claude Code: AskUserQuestion; Codex: `request_user_input`, in the modes that list it; Copilot: `ask_user`) | The owner's answers, or an explicit failure or dismissal | The call waits by itself. Read the answers before any step that depends on them. A failed or dismissed call approves nothing |
| An asynchronous question tool (Codex: `request_user_input_async`) | At once, an acknowledgement that the questions were shown (`accepted: true`) and nothing more; or anything else (a refusal, an error, an empty result), which confirms nothing | After an acknowledgement the answers are owed and come later, as a message from the owner: next section. After anything else, ask in plain text |
| Plain text (no question tool is usable, the tool did not confirm, or the flow asks for plain text: the design read-back, a page's link line) | Nothing | Put the questions in your reply and end the turn. Ending the turn is how a plain-text question waits |

Use a question tool only when the current mode lists it. Never switch modes to get another one.

## After an asynchronous acknowledgement

**An acknowledgement is not the owner's answer.** It says the questions were shown. No option counts as chosen.

- **Not answers:** the acknowledgement, an option the card shows as selected, time that passed, another tool or
  helper finishing, a notice from the host, a message about something else.
- **Only independent work goes on:** work that needs none of the open answers (reading the folder, a check that
  changes nothing they could decide). Never take a step that depends on an open answer, and never answer your own
  question.
- **A turn never ends on a final reply that leaves owed questions unasked.** Such a reply can close the questions
  before the owner had the chance to answer. With answers owed, a turn ends in one of two ways only: the owner
  answered or retired the questions, or your reply is the open questions themselves, in plain text.
- **When no independent work is left, wait once, for at most five minutes,** in sleeps of about a minute (your host's
  own wait or sleep tool, else one plain sleep command at a time, never a loop inside a command), and read what the
  owner sent after each. `pixelriver turn wait` does not hear an answer given in chat (it listens to Home and Play),
  and a tool that waits for helpers is not this wait. A wait that runs out says nothing and picks no default. On Codex, in the one run on record, a turn kept open
  this way kept the questions answerable, and the owner's message arrived inside the running turn.
- **When the five minutes pass with no message from the owner,** write the open questions once in plain text as your
  reply and end the turn. If a hook then continues the turn once, that reply stands: end the turn again, and write
  nothing twice. Never the same questions through the tool again, never a final reply that only says you
  wait. Where you know before you ask that you cannot keep the turn open, ask in plain text from the start.

## When the owner writes

Read their message against the open questions. It may answer all of them, some, or none.

| The message | What it settles |
|---|---|
| Answers every question | All of them |
| Answers some | Only those. The others stay asked on the card until they are answered, handed to you or retired. (In a plain-text batch, also one you wrote out again after a card, the interview's own rule holds: a default you proposed in words stands for a question they passed over, said in one line and recorded as your assumption) |
| "You decide", "your call", for all or for some | A real answer: decide those, say each in one line, and record an agent choice (an assumption), never the owner's decision |
| A question of their own, or something else | Nothing. Answer it and keep your questions open: the rules above still hold. If they say the card is gone, write the open questions in plain text |
| "Cancel", "skip", "later", or a new task | It retires the questions that no longer apply. Say so in one line and invent no answers. When the work comes back to them, ask again only what still matters |

Never record an acknowledgement, a default or an unrelated message as the owner's decision: not with
`pixelriver wiki decision`, not in the brief, not on a design page.

## What PixelRiver's hooks add, where they run

- The tool's result comes back with a PixelRiver line: after an acknowledgement, that the answers are owed; after
  anything else, that the tool did not confirm the questions were shown, so they go out in plain text.
- The owner's first message after the questions comes with a line saying to read it against them. In a
  build it is kept word for word in `pixelriver/sources/brief.md` under "Reply while questions were open": neither an
  answer nor a request. What it decides you file (`pixelriver wiki decision … --at "<its time>"`); a change it asks
  for you plan (`pixelriver wiki request`).
- `pixelriver status` says "waiting on you: answer the agent's questions in chat", and the owner's turn shows the
  first question, until the owner writes or the turn ends, also while you sleep. A command that does work shows as
  running while it runs.
- A turn that tries to end while the answers are owed is continued once per batch of questions, with the reason. Not a
  second time.

The hooks are a backstop, not the rule. They know only what the host tells them: they cannot tell an answer from a
side question, they do not keep a card on the screen, and they see nothing where the host runs no hook for the
question tool, with hooks off or untrusted, or in a chat started above the game's folder. Everything above holds
without them.
