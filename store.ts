// The plugin's store: each person's reports, the digests over them and the findings those made. Server code of this
// plugin only: it checks no caller, `retros.ts` and `desk.ts` do.

import {
	and,
	arr,
	bool,
	type Ctx,
	EpochMs,
	epochNow,
	eq,
	evolveTable,
	type FacetHost,
	int,
	invalid,
	json,
	method,
	NO_TIME,
	nul,
	obj,
	opt,
	PersonId,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	queries,
	query,
	SessionId,
	str,
	union,
	uuidv7,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	type Area,
	DIGEST_MAX,
	FindingId,
	FindingRow,
	FindingStatus,
	ReportId,
	ReportRow,
	type ReportState,
	type Severity,
} from "./contract.ts";
import { EVERYWHERE, merged } from "./merge.ts";
import { messages } from "./messages.ts";
import { DIGESTED, KnownFinding, Task } from "./own.ts";
import { autoretroPlugin } from "./plugin.ts";

/** One row per retrospective asked for. `by_person`: the inbox; `by_state`: what waits; `by_session`: a save's. */
export const ReportsV1 = autoretroPlugin.table("reports", {
	version: 1,
	columns: {
		report: ReportId,
		person: PersonId,
		session: SessionId,
		sessionName: str(),
		folder: str(),
		state: str<ReportState>(),
		candidates: int(),
		text: str(),
		startedAt: EpochMs,
		endedAt: EpochMs,
	},
	key: ["report"],
	indexes: {
		by_person: ["person", "startedAt", "report"],
		by_state: ["person", "state", "report"],
		by_session: ["session", "state", "report"],
	},
});

/**
 * Version 2: a report's project. One from before isn't `placed` yet: its session says which, once its person looks.
 * `by_project`: what a project's digest takes; `by_placed`: what has none yet.
 */
const Reports = evolveTable(ReportsV1, (t) =>
	t
		.add("project", str<WorkspaceId>({ default: PI_WORKSPACE }))
		.add("projectName", str({ default: "" }))
		.add("placed", bool({ default: false }))
		.index("by_project", ["person", "project", "state", "report"])
		.index("by_placed", ["person", "placed", "report"]),
);

/** One row per digest under way, by its session; gone once it saved or was discarded. */
export const DigestsV1 = autoretroPlugin.table("digests", {
	version: 1,
	columns: { session: SessionId, person: PersonId, reports: json(arr(ReportId), { version: 1 }) },
	key: ["session"],
	indexes: { by_person: ["person", "session"] },
});

/** Version 2: the project whose reports it takes. */
const Digests = evolveTable(DigestsV1, (t) =>
	t.add("project", str<WorkspaceId>({ default: PI_WORKSPACE })).add("projectName", str({ default: "" })),
);

/** One row per finding. `by_person`: the inbox; `by_status`: what waits for a decision. */
export const FindingsV1 = autoretroPlugin.table("findings", {
	version: 1,
	columns: {
		finding: FindingId,
		person: PersonId,
		title: str(),
		area: str<Area>(),
		severity: str<Severity>(),
		where: str(),
		proposal: str(),
		status: str<FindingStatus>(),
		cameBack: bool(),
		reports: json(arr(ReportId), { version: 1 }),
		updatedAt: EpochMs,
	},
	key: ["finding"],
	indexes: {
		by_person: ["person", "updatedAt", "finding"],
		by_status: ["person", "status", "finding"],
	},
});

/** Version 2: a finding's project, or all of them; `placed` as a report's: it follows from its reports. */
const Findings = evolveTable(FindingsV1, (t) =>
	t
		.add("project", str<WorkspaceId>({ default: PI_WORKSPACE }))
		.add("projectName", str({ default: "" }))
		.add("everywhere", bool({ default: false }))
		.add("placed", bool({ default: false }))
		.index("by_placed", ["person", "placed", "finding"]),
);

const Mine = { person: PersonId };
const InProject = { project: WorkspaceId, projectName: str() };

export const RetroStore = autoretroPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		reports: queries(ReportRow, { ofPerson: obj(Mine), waiting: obj(Mine), unplaced: obj(Mine) }),
		findings: queries(FindingRow, { ofPerson: obj(Mine), open: obj(Mine), unplaced: obj(Mine) }),
		digests: queries(obj({ project: WorkspaceId, session: SessionId }), { ofPerson: obj(Mine) }),
		/**
		 * A retrospective asked for. One of the same person still running in that session is taken back, or with `alone`
		 * refuses it.
		 */
		begin: method(
			obj({ ...Mine, ...InProject, session: SessionId, sessionName: str(), alone: bool() }),
			obj({ report: ReportId }),
		),
		read: method(obj({ ...Mine, report: ReportId }), obj({ text: str() })),
		remove: method(obj({ ...Mine, report: ReportId })),
		decide: method(obj({ ...Mine, finding: FindingId, status: FindingStatus })),
		/** The name of `project` as its newest waiting report has it; `null`: none waits for a digest. */
		waitingIn: method(obj({ ...Mine, project: WorkspaceId }), union([str(), nul()])),
		/** A digest in `session` over the oldest reports that wait in a project, in place of its one under way. */
		beginDigest: method(obj({ ...Mine, ...InProject, session: SessionId })),
		/** Gives up the digest of a project, or the one in `session` alone. */
		discardDigest: method(obj({ ...Mine, project: WorkspaceId, session: opt(SessionId) })),
		/** The sessions of the reports that aren't placed yet. */
		toPlace: method(obj(Mine), arr(SessionId)),
		/** Places the reports of `sessions`, and once none is left the findings, by the reports they have. */
		place: method(obj({ ...Mine, sessions: arr(obj({ session: SessionId, ...InProject })) })),
		task: method(obj({ session: SessionId, request: opt(ReportId) }), Task),
		/** A report that the digest of `session` took. */
		digestReport: method(obj({ session: SessionId, report: ReportId }), obj({ text: str() })),
		saveReport: method(
			obj({ session: SessionId, request: opt(ReportId), report: str(), candidates: int(), folder: str() }),
		),
		failReport: method(obj({ session: SessionId, request: ReportId, why: str() })),
		known: method(obj({ session: SessionId }), arr(KnownFinding)),
		saveDigest: method(obj({ session: SessionId, ...DIGESTED })),
		forgetSession: method(obj({ session: SessionId })),
		forgetPersons: method(obj({ persons: arr(PersonId) })),
	},
});

/** The refusal of a report or a finding that isn't the person's, or is gone. */
const gone = () => invalid("args", "autoretro: not here any more", { message: messages.message("gone") });

/** What is in no project has of one. */
const NO_PROJECT = { project: PI_WORKSPACE, projectName: "" } as const;

/** A finding as its person sees it, of its stored `row`. */
function rowOf({
	person: _person,
	placed: _placed,
	...row
}: FindingRow & { readonly person: PersonId; readonly placed: boolean }): FindingRow {
	return row;
}

/** Whose finding `row` is, to a digest of project `here`. */
function scopeOf(row: Pick<FindingRow, "everywhere" | "project">, here: WorkspaceId) {
	if (row.everywhere) return "everywhere";
	return row.project === here ? "here" : "elsewhere";
}

/** How many rows a person's findings or reports are read at a time in a transaction. */
const PAGE = 500;

/** The most earlier reports of a session its next retrospective sees. */
const EARLIER_MAX = 10;

export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(RetroStore, (_params, self) => {
		const reports = self.table(Reports);
		const digests = self.table(Digests);
		const findings = self.table(Findings);
		type Tx = Parameters<Parameters<typeof self.tx>[0]>[0];
		type Root = Ctx<PiRoamPrincipal> | Parameters<typeof self.tx>[1];

		const waiting = (person: PersonId) =>
			query(Reports)
				.where((row) => and(eq(row.person, person), eq(row.state, "ready")))
				.orderBy((row) => row.report, "asc");
		const waitingIn = (person: PersonId, project: WorkspaceId) =>
			query(Reports)
				.where((row) => and(eq(row.person, person), eq(row.project, project), eq(row.state, "ready")))
				.orderBy((row) => row.report, "asc");
		const unplacedReports = (person: PersonId) =>
			query(Reports)
				.where((row) => and(eq(row.person, person), eq(row.placed, false)))
				.orderBy((row) => row.report, "asc");
		const unplacedFindings = (person: PersonId) =>
			query(Findings)
				.where((row) => and(eq(row.person, person), eq(row.placed, false)))
				.orderBy((row) => row.finding, "asc");
		const runningIn = (session: SessionId) =>
			query(Reports)
				.where((row) => and(eq(row.session, session), eq(row.state, "running")))
				.orderBy((row) => row.report, "asc");
		const savedIn = (session: SessionId, state: "ready" | "digested") =>
			query(Reports)
				.where((row) => and(eq(row.session, session), eq(row.state, state)))
				.orderBy((row) => row.report, "desc");
		const digestsOf = (person: PersonId) =>
			query(Digests)
				.where((row) => eq(row.person, person))
				.orderBy((row) => row.session, "desc");
		const findingsOf = (person: PersonId) =>
			query(Findings)
				.where((row) => eq(row.person, person))
				.orderBy((row) => row.updatedAt, "desc");

		/** The digest under way in `session`; refused once it saved or was discarded. */
		const digestIn = async (tx: Tx, session: SessionId) => {
			const digest = await tx.get(digests, { session });
			if (digest === undefined)
				throw invalid("args", "autoretro: no digest is under way in this session: it was saved or discarded");
			return digest;
		};
		const reportOf = async (tx: Tx, person: PersonId, report: ReportId) => {
			const row = await tx.get(reports, { report });
			if (row === undefined || row.person !== person) throw gone();
			return row;
		};
		const run = <R>(fn: (tx: Tx) => Promise<R>, ctx: Root) => self.tx(fn, ctx);

		return {
			reports: self.queries(
				reports,
				{
					map: ({ person: _person, text: _text, placed: _placed, ...row }) => row,
					reads: [
						"report",
						"session",
						"sessionName",
						"project",
						"projectName",
						"folder",
						"state",
						"candidates",
						"startedAt",
						"endedAt",
					],
				},
				{
					// `by_person`.
					ofPerson: ({ person }) =>
						query(Reports)
							.where((row) => eq(row.person, person))
							.orderBy((row) => row.startedAt, "desc"),
					// `by_state`.
					waiting: ({ person }) => waiting(person),
					// `by_placed`.
					unplaced: ({ person }) => unplacedReports(person),
				},
			),
			findings: self.queries(
				findings,
				{
					map: rowOf,
					reads: [
						"finding",
						"title",
						"area",
						"severity",
						"where",
						"proposal",
						"project",
						"projectName",
						"everywhere",
						"status",
						"cameBack",
						"reports",
						"updatedAt",
					],
				},
				{
					// `by_person`.
					ofPerson: ({ person }) => findingsOf(person),
					// `by_placed`.
					unplaced: ({ person }) => unplacedFindings(person),
					// `by_status`.
					open: ({ person }) =>
						query(Findings)
							.where((row) => and(eq(row.person, person), eq(row.status, "open")))
							.orderBy((row) => row.finding, "asc"),
				},
			),
			digests: self.queries(
				digests,
				{ map: ({ project, session }) => ({ project, session }), reads: ["project", "session"] },
				// `by_person`.
				{ ofPerson: ({ person }) => digestsOf(person) },
			),
			begin: ({ person, project, projectName, session, sessionName, alone }, ctx) =>
				run(async (tx) => {
					for (const row of (await tx.page(reports, runningIn(session), PAGE)).items)
						if (row.person === person) {
							if (alone)
								throw invalid("args", "autoretro: one runs already", {
									message: messages.message("runsAlready"),
								});
							tx.delete(reports, { report: row.report });
						}
					const report = uuidv7() as ReportId; // made here, nowhere else
					tx.put(reports, {
						report,
						person,
						session,
						sessionName,
						project,
						projectName,
						placed: true,
						folder: "",
						state: "running",
						candidates: 0,
						text: "",
						startedAt: epochNow(),
						endedAt: NO_TIME,
					});
					return { report };
				}, ctx),
			read: ({ person, report }, ctx) =>
				run(async (tx) => ({ text: (await reportOf(tx, person, report)).text }), ctx),
			remove: ({ person, report }, ctx) =>
				run(async (tx) => {
					await reportOf(tx, person, report);
					tx.delete(reports, { report });
					return null;
				}, ctx),
			decide: ({ person, finding, status }, ctx) =>
				run(async (tx) => {
					const row = await tx.get(findings, { finding });
					if (row === undefined || row.person !== person) throw gone();
					tx.update(findings, { finding }, { status, cameBack: false, updatedAt: epochNow() });
					return null;
				}, ctx),
			waitingIn: ({ person, project }, ctx) =>
				run(
					async (tx) =>
						(await tx.page(reports, waitingIn(person, project), PAGE)).items.at(-1)?.projectName ?? null,
					ctx,
				),
			beginDigest: ({ person, project, projectName, session }, ctx) =>
				run(async (tx) => {
					const taken = (await tx.page(reports, waitingIn(person, project), DIGEST_MAX)).items.map(
						({ report }) => report,
					);
					for (const row of (await tx.page(digests, digestsOf(person), PAGE)).items)
						if (row.project === project) tx.delete(digests, { session: row.session });
					tx.put(digests, { session, person, project, projectName, reports: taken });
					return null;
				}, ctx),
			discardDigest: ({ person, project, session }, ctx) =>
				run(async (tx) => {
					for (const row of (await tx.page(digests, digestsOf(person), PAGE)).items)
						if (row.project === project && (session === undefined || row.session === session))
							tx.delete(digests, { session: row.session });
					return null;
				}, ctx),
			toPlace: ({ person }, ctx) =>
				run(
					async (tx) => [
						...new Set(
							(await tx.page(reports, unplacedReports(person), PAGE)).items.map(({ session }) => session),
						),
					],
					ctx,
				),
			place: ({ person, sessions }, ctx) =>
				run(async (tx) => {
					const of = new Map(sessions.map(({ session, ...place }) => [session, place] as const));
					const placed = new Map<ReportId, { project: WorkspaceId; projectName: string }>();
					let left = false;
					const page = await tx.page(reports, unplacedReports(person), PAGE);
					const loose = (await tx.page(findings, unplacedFindings(person), PAGE)).items;
					for (const { report, session } of page.items) {
						const place = of.get(session);
						if (place === undefined) left = true;
						else placed.set(report, place);
					}
					// A finding says where it belongs once all reports do.
					const where = new Map<FindingId, Pick<FindingRow, "project" | "projectName" | "everywhere">>();
					if (!left && page.next === undefined)
						for (const row of loose) {
							const places = [];
							for (const report of row.reports) {
								const place = placed.get(report) ?? (await tx.get(reports, { report }));
								if (place !== undefined) places.push(place);
							}
							const { project, projectName } = places[0] ?? NO_PROJECT;
							where.set(
								row.finding,
								places.some((place) => place.project !== project)
									? EVERYWHERE
									: { project, projectName, everywhere: false },
							);
						}
					for (const [report, { project, projectName }] of placed)
						tx.update(reports, { report }, { project, projectName, placed: true });
					for (const [finding, place] of where) tx.update(findings, { finding }, { ...place, placed: true });
					return null;
				}, ctx),
			task: ({ session, request }, ctx) =>
				run(async (tx) => {
					const digest = await tx.get(digests, { session });
					if (digest === undefined) {
						const asked = (await tx.page(reports, runningIn(session), PAGE)).items.filter(
							(row) => request === undefined || row.report === request,
						);
						const newest = asked.at(-1);
						if (newest === undefined) return { kind: "none" as const };
						// Only what those who ask have themselves: another person's reports are theirs alone.
						const people = new Set(asked.map(({ person }) => person));
						const earlier = [];
						for (const state of ["ready", "digested"] as const)
							for (const row of (await tx.page(reports, savedIn(session, state), EARLIER_MAX)).items)
								if (people.has(row.person)) earlier.push({ endedAt: row.endedAt, text: row.text });
						earlier.sort((a, b) => b.endedAt - a.endedAt);
						return { kind: "retro" as const, request: newest.report, earlier: earlier.slice(0, EARLIER_MAX) };
					}
					const taken = [];
					for (const report of digest.reports) {
						const row = await tx.get(reports, { report });
						// Removed by its person meanwhile.
						if (row === undefined) continue;
						const { session: of, sessionName, folder, candidates, endedAt } = row;
						taken.push({ report, session: of, sessionName, folder, candidates, endedAt });
					}
					return { kind: "digest" as const, project: digest.projectName, reports: taken };
				}, ctx),
			known: ({ session }, ctx) =>
				run(async (tx) => {
					const { person, project: here } = await digestIn(tx, session);
					return (await allOf(tx, person)).flatMap((row) => {
						const { finding, title, area, severity, status, projectName: project, reports: had } = row;
						const scope = scopeOf(row, here);
						// Dismissed there, it says nothing about here.
						if (scope === "elsewhere" && status === "dismissed") return [];
						const where = scope === "elsewhere" ? "" : row.where;
						return [{ finding, title, area, severity, where, scope, project, status, reports: had.length }];
					});
				}, ctx),
			digestReport: ({ session, report }, ctx) =>
				run(async (tx) => {
					const digest = await digestIn(tx, session);
					if (!digest.reports.includes(report))
						throw invalid("args", `autoretro: ${report} is no report of this digest: \`brief\` lists them`);
					return { text: (await reportOf(tx, digest.person, report)).text };
				}, ctx),
			saveReport: ({ session, request, report: text, candidates, folder }, ctx) =>
				run(async (tx) => {
					// Everybody who asked for it while it ran gets it, unless it is one request's alone.
					const asked = (await tx.page(reports, runningIn(session), PAGE)).items.filter(
						(row) => request === undefined || row.report === request,
					);
					if (asked.length === 0)
						throw invalid(
							"args",
							"autoretro: nobody waits for a retrospective of this session: it was saved or removed",
						);
					for (const { report } of asked)
						tx.update(
							reports,
							{ report },
							{ text, candidates, folder, state: candidates === 0 ? "digested" : "ready", endedAt: epochNow() },
						);
					return null;
				}, ctx),
			failReport: ({ session, request, why }, ctx) =>
				run(async (tx) => {
					const row = await tx.get(reports, { report: request });
					if (row === undefined || row.session !== session || row.state !== "running")
						throw invalid("args", "autoretro: nobody waits for this retrospective");
					tx.update(reports, { report: request }, { state: "failed", text: why, endedAt: epochNow() });
					return null;
				}, ctx),
			saveDigest: ({ session, added, again, fixed }, ctx) =>
				run(async (tx) => {
					const { person, project, projectName, reports: taken } = await digestIn(tx, session);
					const now = epochNow();
					const strange = [...added, ...again].flatMap((each) => each.reports).find((one) => !taken.includes(one));
					if (strange !== undefined)
						throw invalid("args", `autoretro: ${strange} is no report of this digest: \`brief\` lists them`);
					const known = new Map((await allOf(tx, person)).map((row) => [row.finding, row] as const));
					/** Whose the known finding is; none for one this digest wasn't shown. */
					const reachable = (finding: FindingId) => {
						const row = known.get(finding);
						if (row === undefined) return undefined;
						const scope = scopeOf(row, project);
						return scope === "elsewhere" && row.status === "dismissed" ? undefined : scope;
					};
					const unknown = [...again.map(({ finding }) => finding), ...fixed].find(
						(one) => reachable(one) === undefined,
					);
					if (unknown !== undefined)
						throw invalid("args", `autoretro: no known finding ${unknown}: \`findings\` lists them`);
					const foreign = fixed.find((one) => reachable(one) === "elsewhere");
					if (foreign !== undefined)
						throw invalid(
							"args",
							`autoretro: ${foreign} is another project's: this digest can't tell it is fixed`,
						);
					for (const { everywhere, ...said } of added)
						tx.put(findings, {
							...said,
							...(everywhere ? EVERYWHERE : { project, projectName, everywhere }),
							placed: true,
							finding: uuidv7() as FindingId, // made here, nowhere else
							person,
							reports: [...new Set(said.reports)],
							status: "open",
							cameBack: false,
							updatedAt: now,
						});
					for (const given of again) {
						const row = {
							person,
							placed: true,
							...merged(rowOf(known.get(given.finding)!), given, project, now),
						};
						// Named twice, it joins both.
						known.set(given.finding, row);
						tx.put(findings, row);
					}
					// Fixed, it is watched: a report that has it again brings it back.
					const found = new Set(again.map(({ finding }) => finding));
					for (const finding of fixed)
						if (known.get(finding)!.status === "open" && !found.has(finding))
							tx.update(findings, { finding }, { status: "watching", cameBack: false, updatedAt: now });
					for (const report of taken)
						if ((await tx.get(reports, { report })) !== undefined)
							tx.update(reports, { report }, { state: "digested" });
					tx.delete(digests, { session });
					return null;
				}, ctx),
			// A report that was saved is its person's and stays; one that never will be goes with its session.
			forgetSession: ({ session }, ctx) =>
				run(async (tx) => {
					for (const { report } of (await tx.page(reports, runningIn(session), PAGE)).items)
						tx.delete(reports, { report });
					tx.delete(digests, { session });
					return null;
				}, ctx),
			forgetPersons: ({ persons }, ctx) =>
				run(async (tx) => {
					for (const person of persons) {
						tx.deleteWhere(reports, (row) => eq(row.person, person));
						tx.deleteWhere(digests, (row) => eq(row.person, person));
						tx.deleteWhere(findings, (row) => eq(row.person, person));
					}
					return null;
				}, ctx),
		};

		/** Every finding of `person`. */
		async function allOf(tx: Tx, person: PersonId) {
			const all = [];
			let page = await tx.page(findings, findingsOf(person), PAGE);
			all.push(...page.items);
			while (page.next !== undefined) {
				page = await tx.page(findings, findingsOf(person), PAGE, { after: page.next });
				all.push(...page.items);
			}
			return all;
		}
	});
}
