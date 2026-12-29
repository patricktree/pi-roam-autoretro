// `Desk { session }` on the server: what a person asked session `session` for, read and saved by that session's own
// agents alone. The store answers for the session's own request only, so an agent never reaches another's reports.

import { allow, constant, deny, type FacetHost, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { givesTo } from "@earendil-works/pi-roam/v1/server";
import { Desk } from "./own.ts";
import { RetroStore } from "./store.ts";

const NOT_ITS_OWN = deny("autoretro: a session's own agents only");

export function serveDesk(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		Desk,
		({ session }, _principal, _admitted, self) => {
			const store = self.get(RetroStore, {});
			return {
				task: (args, ctx) => store.task({ session, ...args }, ctx),
				report: ({ report }, ctx) => store.digestReport({ session, report }, ctx),
				findings: (_args, ctx) => store.known({ session }, ctx),
				saveReport: (args, ctx) => store.saveReport({ session, ...args }, ctx),
				failReport: (args, ctx) => store.failReport({ session, ...args }, ctx),
				saveDigest: (args, ctx) => store.saveDigest({ session, ...args }, ctx),
			};
		},
		{
			admit: ({ session }, principal, self) => {
				if (principal.kind !== "worker" || principal.session !== session) return constant(NOT_ITS_OWN);
				return self.derive([givesTo(self, session, { kind: "agent", session })], ([given]) =>
					Object.hasOwn(given, session) ? allow({}) : NOT_ITS_OWN,
				);
			},
		},
	);
}
