// The plugin's texts people read: the menu item, the sidebar, the inbox, the tools' switches and the server's refusals.

import { autoretroPlugin } from "./plugin.ts";

export const messages = autoretroPlugin.messages({
	en: {
		retro: "Retrospect",
		archiveAndRetro: "Archive & Retrospect",
		title: "Retros",
		waiting: (count: number) => `${count} waiting`,
		subtitle: "What your sessions suggest you improve. Only you see this.",
		loading: "Loading…",
		empty: "No retros yet. Open a session's ⋯ menu and choose Retrospect or Archive & Retrospect.",

		findings: "Findings",
		noFindings: "No open findings.",
		watching: "Watching",
		dismissed: "Dismissed",
		seen: (count: number) => (count === 1 ? "seen in 1 session" : `seen in ${count} sessions`),
		cameBack: "came back",
		high: "High",
		medium: "Medium",
		low: "Low",
		watch: "Keep watching",
		watchHint: "Hides it until another retro reports it. Also the choice once you fixed it.",
		dismiss: "Dismiss",
		dismissHint: "Hides it for good: later digests don't raise it again.",
		reopen: "Reopen",
		evidence: "Reported by",
		removedReport: "a removed report",

		toDigest: "To digest",
		nothingToDigest: "Nothing to digest.",
		digest: "Digest",
		digestHint: "A Private session turns these reports into findings, then archives itself.",
		digesting: "A digest is running.",
		openSession: "Open session",
		stopDigest: "Discard this digest",
		noModel: "Choose a model in Session defaults first.",

		running: "Running",
		failed: "Without a report",
		failedReport: "ended without a report",
		runningReport: "Retro running",
		lateReport: "No report yet. Open the session to see why.",
		digested: "Digested",
		candidates: (count: number) =>
			count === 0 ? "nothing to improve" : count === 1 ? "1 candidate" : `${count} candidates`,
		remove: "Remove",

		onlyPeople: "Only a person has retros.",
		mayNotSend: "You may not write to this session's agent.",
		mayNotMake: "You may not make a session in Global, where the digest runs.",
		nothingYet: "Nothing is finished in this session yet. Try again after the agent's first answer.",
		runsAlready: "A retro of this session already runs. To start over, remove it in Retros first.",
		gone: "It isn't here any more.",

		kindTitle: "Autoretro tools",
		toolsNote: "Agents write retrospectives and digests with these when you ask for one.",
		toolsHidden: "Disabled here: agents here and below can't write a retrospective.",
		toolBrief: "Read what a retrospective or a digest asks for",
		toolReport: "Read a report while digesting",
		toolFindings: "Read the known findings while digesting",
		toolSaveReport: "Save a retrospective's report",
		toolSaveDigest: "Save a digest's findings",
		tickRead: "Read",
	},
});
