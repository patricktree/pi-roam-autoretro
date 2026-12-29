// The plugin on the page: Archive & Retrospect in a session row's menu, Retros in the sidebar, the inbox, and the
// tools' switches in Settings.

import { type Context, contribute, defineFacet, sessionOf, Translations } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { AutoAwesomeIcon, CheckRow, HistoryIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { CodingRailActions, CodingRailRows, type RailRow } from "@earendil-works/pi-roam/v1/web/coding";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { AUTORETRO_TOOLS, AutoretroToolsKind, InboxKind, InboxView, Retros } from "./contract.ts";
import { Inbox } from "./inbox.tsx";
import { messages } from "./messages.ts";
import { autoretroPlugin } from "./plugin.ts";
import { WaitingCount } from "./waiting-count.tsx";

export default defineFacet((host, self) => {
	// The menu's item calls the server from outside a component: its object holds the retros for it.
	contribute(host, autoretroPlugin.id("menu"), (part) => {
		const retros = part.get(Retros, {});
		const start = (archive: boolean) => async (row: RailRow, ctx: Context) => {
			if (row.kind === "workspace") await retros.start({ session: sessionOf(row.workspace), archive }, ctx);
		};
		const appliesTo = (row: RailRow) => row.kind === "workspace" && row.workspaceKind === SessionWorkspace.name;
		// After every built-in item, right above Archive and Delete….
		part.contribute(CodingRailActions, [
			{
				id: autoretroPlugin.id("retro"),
				title: messages.message("retro"),
				icon: HistoryIcon,
				order: 94,
				appliesTo,
				run: start(false),
			},
			{
				id: autoretroPlugin.id("archive-and-retro"),
				title: messages.message("archiveAndRetro"),
				icon: AutoAwesomeIcon,
				order: 95,
				appliesTo,
				run: start(true),
			},
		]);
	});
	// Pi Roam lists the inbox among Global's things by itself: its row only gains the count.
	self.contribute(CodingRailRows, [{ kind: InboxKind.name, line: WaitingCount }]);
	thingPage(self, InboxKind, {
		title: messages.message("title"),
		icon: AutoAwesomeIcon,
		views: [{ id: InboxView, title: messages.message("title"), component: Inbox, area: "main" }],
	});
	switchesPage(self, AutoretroToolsKind, {
		title: messages.message("kindTitle"),
		icon: AutoAwesomeIcon,
		makeRow: CheckRow,
		note: messages.message("toolsNote"),
		hiddenLine: messages.message("toolsHidden"),
		switches: AUTORETRO_TOOLS,
		labels: {
			brief: { label: messages.message("toolBrief") },
			report: { label: messages.message("toolReport") },
			findings: { label: messages.message("toolFindings") },
			save_report: { label: messages.message("toolSaveReport") },
			save_digest: { label: messages.message("toolSaveDigest") },
		},
	});
	self.contribute(Translations, messages.translations);
});
