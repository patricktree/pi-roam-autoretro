// `Retros {}` on the server: the calling person's own reports and findings, and what they ask agents for. A request
// goes to a session's agent as that person's own message, so it needs what writing there themselves would need; a
// digest runs in a Private session of theirs, as reports may quote sessions nobody else may read.

import {
	ArchivedPlace,
	allow,
	type Ctx,
	constant,
	deny,
	type FacetHost,
	forbidden,
	type Host,
	invalid,
	isChordError,
	type PersonId,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	until,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { callerKey, makeWorkspace, ServerRuntime, SessionAccess, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ARCHIVE_REQUEST, DIGEST_REQUEST } from "./brief.ts";
import { Retros } from "./contract.ts";
import { messages } from "./messages.ts";
import { Copies } from "./own.ts";
import { RetroStore } from "./store.ts";

type Person = Extract<PiRoamPrincipal, { readonly kind: "person" }>;

/** The most digests shown as running, one a project. */
const DIGESTS_SHOWN = 100;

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
			const digests = self.liveQuery(store.digests.ofPerson, { person }, { first: DIGESTS_SHOWN });
			const looseReports = self.count(store.reports.unplaced, { person });
			const looseFindings = self.count(store.findings.unplaced, { person });
			const place = async (ctx: Ctx<PiRoamPrincipal>) => {
				const sessions = [];
				for (const session of await store.toPlace({ person }, ctx))
					sessions.push({ session, ...(await foundProject(runtime.value.host, session, ctx)) });
				await store.place({ person, sessions }, ctx);
			};
			return {
				waiting: self.derive([waiting, open], ([reports, findings]) => reports + findings),
				digesting: self.derive([digests], ([{ rows }]) => rows),
				unplaced: self.derive([looseReports, looseFindings], ([reports, findings]) => reports + findings > 0),
				reports: self.list("reports", [[store.reports.ofPerson, { person }]]).value,
				findings: self.list("findings", [[store.findings.ofPerson, { person }]]).value,
				start: async ({ session, archive }, ctx) => {
					await maySend(session, principal, ctx);
					const at = await runtime.value.host.root((root) => placeOf(session, root), ctx);
					const { report } = await store.begin({ person, session, ...at, alone: !archive }, ctx);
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
				digest: async ({ project, model }, ctx) => {
					await place(ctx);
					const projectName = await store.waitingIn({ person, project }, ctx);
					if (projectName === null)
						throw invalid("args", "autoretro: no report waits", { message: messages.message("nothingToDigest") });
					const pi = await things.pi({}, ctx);
					const makes = async (at: WorkspaceId) => {
						const here = await things.answerOf(
							{ workspace: at, thing: at, callerKey: callerKey(principal) },
							ctx,
						);
						return here?.makes?.includes(SessionWorkspace.name) === true;
					};
					// In its project, whose folder and models it then has; in Global where that is archived or not theirs.
					const at = project !== PI_WORKSPACE && (await makes(project)) ? project : pi;
					if (at === pi && !(await makes(pi)))
						throw forbidden("autoretro: may make a session neither in the project nor in Global", {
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
											workspace: at,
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
					await store.beginDigest({ person, project, projectName, session }, ctx);
					try {
						await ask(runtime.value.host, session, principal, DIGEST_REQUEST, session, ctx);
					} catch (error) {
						await store.discardDigest({ person, project, session }, ctx);
						throw error;
					}
					return { session };
				},
				discardDigest: ({ project }, ctx) => store.discardDigest({ person, project }, ctx),
				place: async (ctx) => {
					await place(ctx);
					return null;
				},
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

type InProject = { readonly project: WorkspaceId; readonly projectName: string };
const NO_PROJECT: InProject = { project: PI_WORKSPACE, projectName: "" };

/** Workspace `at` as a project, read as the server: none for Global. */
async function projectAt(at: WorkspaceId | null, root: Ctx<PiRoamPrincipal>): Promise<InProject> {
	if (at === null) return NO_PROJECT;
	const { name, parent } = await until((await root.get(Workspace, { workspace: at })).info, () => true, root);
	return parent === null ? NO_PROJECT : { project: at, projectName: name };
}

/** Live session `session`'s name and project, read as the server. */
async function placeOf(
	session: SessionId,
	root: Ctx<PiRoamPrincipal>,
): Promise<InProject & { readonly sessionName: string }> {
	const { name, parent } = await until((await root.get(Workspace, { workspace: session })).info, () => true, root);
	return { sessionName: name, ...(await projectAt(parent, root)) };
}

/**
 * The project of session `session`, live or archived; none once it is removed, or archived with its project. Of an
 * archived one Pi Roam tells only a person, who has to be let in where it was: `ctx` is theirs.
 */
async function foundProject(
	host: Pick<Host<PiRoamPrincipal>, "root">,
	session: SessionId,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<InProject> {
	const live = await unlessDenied(host.root((root) => placeOf(session, root), ctx));
	if (live !== undefined) return { project: live.project, projectName: live.projectName };
	const parent = await unlessDenied(parentOfArchived(session, ctx));
	if (parent === undefined) return NO_PROJECT;
	return (await unlessDenied(host.root((root) => projectAt(parent, root), ctx))) ?? NO_PROJECT;
}

/** Where archived session `session` would come back. */
async function parentOfArchived(session: SessionId, ctx: Ctx<PiRoamPrincipal>): Promise<WorkspaceId> {
	return until((await ctx.get(ArchivedPlace, { workspace: session })).parent, () => true, ctx);
}

/** What `read` gives; `undefined` where it is denied: what it reads is archived, gone, or not theirs. */
async function unlessDenied<T>(read: Promise<T>): Promise<T | undefined> {
	try {
		return await read;
	} catch (error) {
		if (isChordError(error, "forbidden")) return undefined;
		throw error;
	}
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
