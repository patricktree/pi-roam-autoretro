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
	type PiRoamPrincipal,
	queries,
	query,
	SessionId,
	str,
	union,
	uuidv7,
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
import { merged } from "./merge.ts";
import { messages } from "./messages.ts";
import { DIGESTED, KnownFinding, Task } from "./own.ts";
import { autoretroPlugin } from "./plugin.ts";

/** One row per retrospective asked for. `by_person`: the inbox; `by_state`: what waits; `by_session`: a save's. */
const Reports = autoretroPlugin.table("reports", {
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

/** One row per digest under way, by its session; gone once it saved or was discarded. */
const Digests = autoretroPlugin.table("digests", {
	version: 1,
	columns: { session: SessionId, person: PersonId, reports: json(arr(ReportId), { version: 1 }) },
	key: ["session"],
	indexes: { by_person: ["person", "session"] },
});

/** One row per finding. `by_person`: the inbox; `by_status`: what waits for a decision. */
const Findings = autoretroPlugin.table("findings", {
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

const Mine = { person: PersonId };

export const RetroStore = autoretroPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		reports: queries(ReportRow, { ofPerson: obj(Mine), waiting: obj(Mine) }),
		findings: queries(FindingRow, { ofPerson: obj(Mine), open: obj(Mine) }),
		digests: queries(obj({ session: SessionId }), { ofPerson: obj(Mine) }),
		/**
		 * A retrospective asked for. One of the same person still running in that session is taken back, or with `alone`
		 * refuses it.
		 */
		begin: method(obj({ ...Mine, session: SessionId, sessionName: str(), alone: bool() }), obj({ report: ReportId })),
		read: method(obj({ ...Mine, report: ReportId }), obj({ text: str() })),
		remove: method(obj({ ...Mine, report: ReportId })),
		decide: method(obj({ ...Mine, finding: FindingId, status: FindingStatus })),
		/** Whether any report waits for a digest. */
		anyWaiting: method(obj(Mine), bool()),
		/** A digest in `session` over the oldest reports that wait; it takes the place of the person's one under way. */
		beginDigest: method(obj({ ...Mine, session: SessionId })),
		/** Gives up the digest of `session`, or every one of the person's. */
		discardDigest: method(obj({ ...Mine, session: union([SessionId, nul()]) })),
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
					map: ({ report, session, sessionName, folder, state, candidates, startedAt, endedAt }) => ({
						report,
						session,
						sessionName,
						folder,
						state,
						candidates,
						startedAt,
						endedAt,
					}),
					reads: ["report", "session", "sessionName", "folder", "state", "candidates", "startedAt", "endedAt"],
				},
				{
					// `by_person`.
					ofPerson: ({ person }) =>
						query(Reports)
							.where((row) => eq(row.person, person))
							.orderBy((row) => row.startedAt, "desc"),
					// `by_state`.
					waiting: ({ person }) => waiting(person),
				},
			),
			findings: self.queries(
				findings,
				{
					map: ({ person: _person, ...row }) => row,
					reads: [
						"finding",
						"title",
						"area",
						"severity",
						"where",
						"proposal",
						"status",
						"cameBack",
						"reports",
						"updatedAt",
					],
				},
				{
					// `by_person`.
					ofPerson: ({ person }) => findingsOf(person),
					// `by_status`.
					open: ({ person }) =>
						query(Findings)
							.where((row) => and(eq(row.person, person), eq(row.status, "open")))
							.orderBy((row) => row.finding, "asc"),
				},
			),
			digests: self.queries(
				digests,
				{ map: ({ session }) => ({ session }), reads: ["session"] },
				// `by_person`.
				{ ofPerson: ({ person }) => digestsOf(person) },
			),
			begin: ({ person, session, sessionName, alone }, ctx) =>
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
			anyWaiting: ({ person }, ctx) =>
				run(async (tx) => (await tx.page(reports, waiting(person), 1)).items.length > 0, ctx),
			beginDigest: ({ person, session }, ctx) =>
				run(async (tx) => {
					const taken = (await tx.page(reports, waiting(person), DIGEST_MAX)).items.map(({ report }) => report);
					for (const row of (await tx.page(digests, digestsOf(person), PAGE)).items)
						tx.delete(digests, { session: row.session });
					tx.put(digests, { session, person, reports: taken });
					return null;
				}, ctx),
			discardDigest: ({ person, session }, ctx) =>
				run(async (tx) => {
					for (const row of (await tx.page(digests, digestsOf(person), PAGE)).items)
						if (session === null || row.session === session) tx.delete(digests, { session: row.session });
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
					return { kind: "digest" as const, reports: taken };
				}, ctx),
			known: ({ session }, ctx) =>
				run(async (tx) => {
					const { person } = await digestIn(tx, session);
					return (await allOf(tx, person)).map(
						({ finding, title, area, severity, where, status, reports: had }) => ({
							finding,
							title,
							area,
							severity,
							where,
							status,
							reports: had.length,
						}),
					);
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
					const { person, reports: taken } = await digestIn(tx, session);
					const now = epochNow();
					const strange = [...added, ...again].flatMap((each) => each.reports).find((one) => !taken.includes(one));
					if (strange !== undefined)
						throw invalid("args", `autoretro: ${strange} is no report of this digest: \`brief\` lists them`);
					const known = new Map((await allOf(tx, person)).map((row) => [row.finding, row] as const));
					const unknown = [...again.map(({ finding }) => finding), ...fixed].find((one) => !known.has(one));
					if (unknown !== undefined)
						throw invalid("args", `autoretro: no known finding ${unknown}: \`findings\` lists them`);
					for (const said of added)
						tx.put(findings, {
							...said,
							finding: uuidv7() as FindingId, // made here, nowhere else
							person,
							reports: [...new Set(said.reports)],
							status: "open",
							cameBack: false,
							updatedAt: now,
						});
					for (const given of again) {
						const row = { person, ...merged(known.get(given.finding)!, given, now) };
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
