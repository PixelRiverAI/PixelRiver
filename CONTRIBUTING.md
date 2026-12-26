# Contributing to PixelRiver

Pixel River Inc. develops PixelRiver in a private repository. The public repository holds its releases, so it takes
issues, not pull requests. Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md).

## Bugs and ideas

Open an issue with the bug report or the feature request form. For a bug, include:

- the host and its version (Claude Code, Codex or GitHub Copilot CLI), `pixelriver --version`, your operating system
  and `node --version` (PixelRiver needs Node.js 24 or newer);
- what you ran (the command or the prompt), what you expected and what happened, with the output or the error, and a
  screenshot when the problem is visual. For game interfaces, include the style, Menus & HUD choice,
  screen size and input device, and describe what you expected to see or do there. For a font size
  or button style warning, include the peak screen named in the playtest report. For custom servers,
  include the launch command with private values removed and whether the port was available to retry.
- the steps that reproduce it. For navigation or viewer issues, include the mode (Studio, Editor or
  Workshop), the kind of object and the selected view. For connection issues include the affected
  scope and a minimal example of the declared links. For comparisons include the two choice values
  and whether Cancel restored the original frame. For a Workshop recipe, include the method,
  the estimate before and after sending and whether **Check request** found the original.
  Omit local session links, request IDs and private receipt files.
- For service setup, report the requested task, whether the account used a custom name and which
  step failed. Replace account names with examples. Leave out keys and connection links.
- For handheld releases, distinguish a public `.river` from a private `.river.json` transfer. Include the
  failing command, validation message and the version and fingerprint from `pixelriver feed status`.
  For source issues, include the local ZIP check result or external link status. Omit source code,
  local paths, private builds, game saves and registry verification tokens.
- For Editor issues, include the build number, 2D or 3D view, input device, selected tool and which
  panels were visible. For agent requests, report whether the direction was queued or received, or
  which proposed value you tried. For an interview, include the agent host, the mode in
  **Studio → Settings** and the step where it stopped. Say whether you used **Quick**,
  **Full** or switched between them, and whether you returned from **Review**.
  For Questions, include the question number. For **Visual target**, note which action
  failed and which version you chose, including whether you were editing an earlier image.
  For **Sound**, distinguish previewing a style, selecting one and writing custom details.
  For **Settings**, include whether it opened on first use or from the interview’s top bar.
  Leave private pictures out of the report. For AI fill, include the field name
  and whether it was blank or already had text. For Agent chat, include whether an edit was
  suggested, applied or undone. Omit links, credentials and private answers. For **Review set**, include the view types and picks.
  For **Build history**, include both build numbers and whether you chose Play, Compare or Restore as new.

Your agent can run `pixelriver feedback export`, which writes a bundle of how the session went with paths and names
replaced. Read it first, then attach it if you want; it sends nothing. Leave keys, personal names and private paths
out of an issue.

For an idea, say what you are trying to do, where PixelRiver falls short today, and how you would know it worked.

## Security problems

Report them privately from the repository's **Security** tab, as [SECURITY.md](SECURITY.md) says, never in a public
issue.

## Pull requests

Pull requests are not accepted: the code is developed in a private repository, and fixes reach users in a release.

## What happens to what you send

Pixel River Inc. may use the ideas, bug reports and suggestions you send freely, in PixelRiver and anywhere else, and
owes you nothing for them ([LICENSE](LICENSE), section 7). Files of your game that you attach to show a problem stay
yours and are used only to look into your report.
