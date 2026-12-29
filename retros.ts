// `Retros {}` on the server: the calling person's own reports and findings, and what they ask agents for. A request
// goes to a session's agent as that person's own message, so it needs what writing there themselves would need; a
// digest runs in a Private session of theirs, as reports may quote sessions nobody else may read.

import {
	allow,
	type Ctx,
	constant,
	deny,
	type FacetHost,
	forbidden,
	type Host,
	invalid,
	type PersonId,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	until,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import { callerKey, makeWorkspace, ServerRuntime, SessionAccess, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ARCHIVE_REQUEST, DIGEST_REQUEST } from "./brief.ts";
import { Retros } from "./contract.ts";
import { messages } from "./messages.ts";
import { Copies } from "./own.ts";
import { RetroStore } from "./store.ts";

type Person = Extract<PiRoamPrincipal, { readonly kind: "person" }>;

const NOT_A_PERSON = deny("autoretro: only a person has retros", messages.message("onlyPeople"));

export function serveRetros(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		Retros,
		(_params, principal, _admitted, self) => {
			// Admission let nobody else in.
			if (principal.kind !== "person") throw forbidden("autoretro: only a person has retros");
			const { person } = principal;
			const store = self.get(RetroStore, {});
			const things = self.get(Things, {});
			const runtime = self.registry(ServerRuntime);
			const waiting = self.count(store.reports.waiting, { person });
			const open = self.count(store.findings.open, { person });
			const digests = self.liveQuery(store.digests.ofPerson, { person }, { first: 1 });
			return {
				waiting: self.derive([waiting, open], ([reports, findings]) => reports + findings),
				digesting: self.derive([digests], ([{ rows }]) => rows[0]?.session ?? null),
				reports: self.list("reports", [[store.reports.ofPerson, { person }]]).value,
				findings: self.list("findings", [[store.findings.ofPerson, { person }]]).value,
				start: async ({ session, archive }, ctx) => {
					await maySend(session, principal, ctx);
					const sessionName = await runtime.value.host.root((root) => nameOf(session, root), ctx);
					const { report } = await store.begin({ person, session, sessionName, alone: !archive }, ctx);
					try {
						if (archive) await ask(runtime.value.host, session, principal, ARCHIVE_REQUEST, report, ctx);
						else
							await runtime.value.host.root(
								async (root) => (await root.get(Copies, { session })).start({ request: report }, root),
								ctx,
							);
					} catch (error) {
						await store.remove({ person, report }, ctx);
						throw error;
					}
					return null;
				},
				digest: async ({ model }, ctx) => {
					if (!(await store.anyWaiting({ person }, ctx)))
						throw invalid("args", "autoretro: no report waits", { message: messages.message("nothingToDigest") });
					const pi = await things.pi({}, ctx);
					const here = await things.answerOf({ workspace: pi, thing: pi, callerKey: callerKey(principal) }, ctx);
					if (here?.makes?.includes(SessionWorkspace.name) !== true)
						throw forbidden("autoretro: may not make a session in Global", {
							message: messages.message("mayNotMake"),
						});
					const session = await runtime.value.host.root(
						async (root) =>
							sessionOf(
								(
									await makeWorkspace(
										await root.get(Things, {}),
										SessionWorkspace,
										{
											workspace: pi,
											name: `Retro digest ${new Date().toISOString().slice(0, 10)}`,
											input: { shared: false, ...(model === undefined ? {} : { model }) },
											by: { kind: "person", person },
										},
										root,
									)
								).workspace,
							),
						ctx,
					);
					await store.beginDigest({ person, session }, ctx);
					try {
						await ask(runtime.value.host, session, principal, DIGEST_REQUEST, session, ctx);
					} catch (error) {
						await store.discardDigest({ person, session }, ctx);
						throw error;
					}
					return { session };
				},
				discardDigest: (ctx) => store.discardDigest({ person, session: null }, ctx),
				read: ({ report }, ctx) => store.read({ person, report }, ctx),
				remove: ({ report }, ctx) => store.remove({ person, report }, ctx),
				decide: ({ finding, status }, ctx) => store.decide({ person, finding, status }, ctx),
			};
		},
		{ admit: (_params, principal) => constant(principal.kind === "person" ? allow({}) : NOT_A_PERSON) },
	);
}

/** Refuses a person who may not write to `session`'s agent now. */
async function maySend(session: SessionId, principal: Person, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	const access = await ctx.get(SessionAccess, { session, callerKey: callerKey(principal) });
	try {
		const answer = await until(access.answer, (now) => now !== undefined, ctx);
		if (answer?.ticks.includes("send") !== true)
			throw forbidden("autoretro: may not write to this session's agent", {
				message: messages.message("mayNotSend"),
			});
	} finally {
		access.release();
	}
}

/** Session `session`'s name, read as the server: its caller may write to its agent. */
async function nameOf(session: SessionId, root: Ctx<PiRoamPrincipal>): Promise<string> {
	return (await until((await root.get(Workspace, { workspace: session })).info, () => true, root)).name;
}

/** Sends `text` to `session`'s main agent as `principal`'s message; one that works reads it once its run ended. */
async function ask(
	host: Pick<Host<PiRoamPrincipal>, "root">,
	session: SessionId,
	{ person, name }: { readonly person: PersonId; readonly name: string },
	text: string,
	id: string,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<void> {
	await host.root(
		async (root) =>
			(await root.get(SessionControl, { session })).send(
				{
					text,
					author: { kind: "person", person, name },
					requestId: `autoretro:${id}`,
					whenBusy: "followUp",
				},
				root,
			),
		ctx,
	);
}
