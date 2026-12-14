# Security

PixelRiver runs commands for AI agents on your machine and brokers your API keys, so security reports matter to us.

## Reporting a problem

Please report security problems privately, not in a public issue, through the private form on the repository's
**Security** tab: https://github.com/PixelRiverAI/PixelRiver/security/advisories/new. Include what you found, how
to reproduce it, and what an attacker could do with it. We aim to answer within a week. If the form is not available,
write to licensing@pixelriver.ai and ask for a private contact, leaving every detail of the problem out of that first mail.

Fixes go into the latest release; update to it to get them.

Examples of what we want to hear about:

- an API key reaching the agent's chat, a command line, a file or a log, or a host other than the provider's own;
- a game folder (for example a cloned repository) that makes PixelRiver run code, write or delete files outside the
  game folder, or connect services without the user's yes;
- a game folder that brings its own yes: a hands-off build, keep-going, paid calls, an allowance or workflows that
  PixelRiver acts on though the user never gave them on this machine, or learnings it carries into the user's other
  games without asking;
- a local page or server PixelRiver starts that another website or program can read or drive.

## What PixelRiver protects, and what it does not

PixelRiver keeps keys out of the agent's chat, commands, files and logs and sends them only to the provider's own API
hosts. That protects against accidents, not against a misbehaving agent: the agent runs as you, and a program it starts
with `pixelriver run --with` gets the key. Use a separate key with a low spending limit for PixelRiver.

A game's `pixelriver/project.json` travels with the game, so it holds the team's intent but never your yes: a hands-off
build, keep-going, paid approval, an allowance and workflow consent count only when you gave them on this machine for
that folder (`pixelriver project set` records them in `~/.pixelriver/projects.json`, by the folder's real path), and a
finished game's learnings reach your other games without asking only when `pixelriver init` made the game here.

The README's section on what PixelRiver runs and writes, and
[known limitations](plugin/skills/pixelriver-services/references/known-limitations.md), describe the details.

## The test key store

PixelRiver's own test suite can keep keys in a plain JSON file instead of the OS key store. It is used only when
`PIXELRIVER_TEST=1` and `PIXELRIVER_TEST_KEYSTORE=memory:<absolute path to a JSON file>` are both set, and it is
refused for the default home (`~/.pixelriver`): `PIXELRIVER_HOME` must name another folder. While it is active,
`pixelriver keys doctor` says so. Never set these variables outside a test run.

The same rule holds for `PIXELRIVER_TEST_EXECUTORS`, which makes a recipe run's worker load a module of stand-in step
code in place of PixelRiver's own: only with `PIXELRIVER_TEST=1` and a `PIXELRIVER_HOME` other than the default. That
module is the whole table of step code (a step it does not list does not run), it may not list PixelRiver's own code
of a step that can spend money (refused), and every step a stand-in ran is marked as a test's in the run's receipt.
