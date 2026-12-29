# Autoretro

Have a session look back at itself. Its agent reviews what went wrong and what would prevent it, the report lands in your inbox, and a digest turns many reports into one ranked list of improvements.

**Powered by [Matt Pocock's skills](https://github.com/mattpocock/skills), unmodified.** His [`retro`](https://github.com/mattpocock/skills/tree/main/skills/engineering/retro) skill runs the retrospectives. The inbox and the digest across sessions are Autoretro's.

![A session's menu with Retrospect and Archive & Retrospect right above Archive](docs/media/menu.png)

## For people

1. **Look back.** In a session's `⋯` menu, choose one of two:
   - **Archive & Retrospect**, when you're done with it. The session's agent writes the retrospective, saves it, and only then archives the session. You can go on elsewhere meanwhile.
   - **Retrospect**, when you want to go on. A copy of the conversation writes it: nothing is added to the session, and you and its agent can go on right away. The copy shows among the session's subagents while it works, where you can watch or stop it.
2. **Digest.** Open **Retros** in the sidebar, which shows how much waits. (Not there? The switch at the sidebar's foot hides things.) It is grouped by project. Once a few reports of a project wait, press its **Digest**: a Private session in that project reads them, merges what has the same cause, and ranks it. Then it archives itself.
3. **Decide.** Each finding says what to change, where, and in how many sessions it was seen.
   - **Keep watching** hides it until another retro reports it. Choose this once you fixed it, too: if it comes back, you hear of it.
   - **Dismiss** hides it for good. Later digests don't raise it again.

![The inbox: a finding for all projects, then those of the project acme-web, each with Keep watching and Dismiss](docs/media/findings.png)

![A finding opened: the exact change, and the sessions that reported it](docs/media/finding.png)

**All projects** holds what no single repository can fix, such as a line in your global agent instructions. A digest puts a finding there when it says so itself, or when it meets another project's finding again and one change would solve both.

Autoretro changes nothing in your repositories. It proposes, you decide.

You can look back at a session more than once. The next retrospective sees your earlier reports of it and says only what is new.

### When something goes wrong

- **Archive & Retrospect fails or saves nothing:** the session is not archived. Its report stays under **Running**, with a link to the session, and you can ask again.
- **A copy fails or you stop it:** the inbox says why, under **Without a report**.
- **You need to start a Retrospect over:** remove the running one in the inbox first. Its copy goes on until you stop it, but saves nothing.
- **It found nothing to improve:** that's a good result. The report goes straight to **Digested** and needs no attention.
- **A digest is stuck:** **Discard this digest**. Its reports wait again.

## Install

On the Plugins page choose **Add plugin**, or run:

```sh
pi-roam plugin install git:github.com/patricktree/pi-roam-autoretro
```

It needs Pi Roam 1.12 or newer.

## Privacy and access

- **Your retros are yours alone.** Reports and findings show only to the person who asked for them, as they may quote Private sessions. Pi Roam shows them to nobody else, not even the owner of the Pi (who can read the server's database, as ever). A digest's session is Private; as with every Private session, Admins of the places above it can open it.
- A report outlives its session: delete a session for good and its saved report stays until you remove it.
- To ask for a retrospective you need to be able to write to the session's agent (Participant). It runs on that session's model, and costs what a long answer there costs. Retrospect's copy reads the whole conversation once more; what the prompt cache still holds is cheaper.
- To open the inbox you need a role in Global. A digest runs in its project, on the model of the Session defaults there. Where you may make no session in the project, or it is archived, it runs in Global.
- A digest sees the titles of your findings in other projects, never their reports or proposals. What you dismissed there it doesn't see at all.
- A digest takes at most 40 reports of its project, the oldest first.
- Agents get their tools only for this. Switch them off anywhere under Settings, **Autoretro tools**.

## The skills

`retro` and `writing-for-agents`, which `retro` refers to, are in [`vendor/mattpocock-skills`](vendor/mattpocock-skills) byte for byte, pinned to a commit with their hashes ([`pin.json`](vendor/mattpocock-skills/pin.json)). CI compares them with that commit.

Autoretro hands them to the agent whole. What an unattended run needs beside them (save the report instead of presenting it, change nothing) stands before them, in [`brief.ts`](brief.ts), never in them.

Skills © 2026 Matt Pocock, [MIT](vendor/mattpocock-skills/LICENSE). Autoretro is an independent project, not one of his.

## Develop

Needs Node 26.15.1 or newer, as Pi Roam does.

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test                 # with a real server, real session workers and a scripted model; the page test needs Chrome
npm run skills:update    # takes the skills' newest commit
npm run skills:check     # compares them with the pinned commit online
```

`CHROMIUM_BIN` names a Chrome or Chromium that the page test doesn't find by itself.
