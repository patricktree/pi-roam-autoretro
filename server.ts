// The plugin on the server: its store, a person's retros, a session's desk, the tools' switches, and the rows that go
// with a session or a person removed for good.

import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { PersonsRemoved, thingServer } from "@earendil-works/pi-roam/v1/server";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { AUTORETRO_TOOLS, AutoretroToolsKind, InboxKind } from "./contract.ts";
import { serveDesk } from "./desk.ts";
import { autoretroPlugin } from "./plugin.ts";
import { serveRetros } from "./retros.ts";
import { RetroStore, serveStore } from "./store.ts";

const Switches = autoretroPlugin.thingValue(AutoretroToolsKind, "switches", switchesValue(AUTORETRO_TOOLS));

export default defineFacet((host) => {
	serveToolSwitches(host, AutoretroToolsKind, AUTORETRO_TOOLS, Switches);
	thingServer(host, InboxKind, { implement: () => ({}) });
	serveStore(host);
	serveRetros(host);
	serveDesk(host);
	contribute(host, autoretroPlugin.id("forget"), (self) => {
		const store = self.get(RetroStore, {});
		self.contribute(SessionRemoved, async (session, ctx) => void (await store.forgetSession({ session }, ctx)));
		self.contribute(
			PersonsRemoved,
			async (persons, ctx) => void (await store.forgetPersons({ persons: [...persons] }, ctx)),
		);
	});
});
