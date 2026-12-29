// What only this plugin's server and workers share: a session's desk, where its agent reads what it was asked for and
// saves what it wrote.

import {
	arr,
	bool,
	EpochMs,
	int,
	lit,
	method,
	obj,
	oneOf,
	opt,
	Server,
	Session,
	SessionId,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { DIGEST_MAX, FINDING, FindingId, FindingStatus, REPORT_MAX, ReportId } from "./contract.ts";
import { autoretroPlugin } from "./plugin.ts";

/** A report as a digest sees it before it reads it. */
export const DigestReport = obj({
	report: ReportId,
	/** Two reports of one session are one place where a thing happened. */
	session: SessionId,
	sessionName: str(),
	folder: str(),
	candidates: int({ min: 0 }),
	endedAt: EpochMs,
});

/**
 * A finding earlier digests made, as the next one matches against it: without its proposal, as there may be many. One of
 * another project comes without its place too, and not at all once it is dismissed there.
 */
export const KnownFinding = obj({
	finding: FindingId,
	title: FINDING.title,
	area: FINDING.area,
	severity: FINDING.severity,
	where: str(),
	/** Of the digest's project, of all projects, or of another project. */
	scope: oneOf("here", "everywhere", "elsewhere"),
	/** Its project's name; empty for none, and for all. */
	project: str(),
	status: FindingStatus,
	reports: int({ min: 0 }),
});

/** An earlier report of the same session, so that the next one says only what is new. */
export const EarlierReport = obj({ endedAt: EpochMs, text: str() });

/**
 * What session `session` was asked for: nothing, a retrospective of itself (`request`: the newest one asked for;
 * `earlier`: what those who ask have of it already, the newest first), or a digest of the
 * reports of `project` (its name; empty: of sessions in none).
 */
export const Task = union([
	obj({ kind: lit("none") }),
	obj({ kind: lit("retro"), request: ReportId, earlier: arr(EarlierReport) }),
	obj({ kind: lit("digest"), project: str(), reports: arr(DigestReport) }),
]);

const FromReports = arr(ReportId, { min: 1, max: DIGEST_MAX });

/** A finding no digest had yet. */
export const NewFinding = obj({ ...FINDING, everywhere: bool(), reports: FromReports });

/** A known finding that reports of this digest have too; what is left out stays as it is. */
export const FoundAgain = obj({
	finding: FindingId,
	severity: opt(FINDING.severity),
	proposal: opt(FINDING.proposal),
	everywhere: opt(bool()),
	reports: FromReports,
});

/** What a digest came to: `fixed` names known open findings that turned out to be fixed. */
export const DIGESTED = {
	added: arr(NewFinding, { max: 200 }),
	again: arr(FoundAgain, { max: 500 }),
	fixed: arr(FindingId, { max: 500 }),
};

/** Session `session`'s desk, for its own worker: it reaches only what a person asked that session for. */
export const Desk = autoretroPlugin.remote("desk", {
	version: 4, // projects
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		/** What was asked for: here, or by retrospective `request` alone. */
		task: method(obj({ request: opt(ReportId) }), Task),
		/** A report of the digest running here. */
		report: method(obj({ report: ReportId }), obj({ text: str() })),
		/** Every known finding of the person whose digest runs here. */
		findings: method(obj({}), arr(KnownFinding)),
		/** Saves a report: for request `request` alone, or for everybody who waits for one of this session. */
		saveReport: method(
			obj({
				request: opt(ReportId),
				report: str({ min: 1, max: REPORT_MAX }),
				candidates: int({ min: 0, max: 200 }),
				folder: str(),
			}),
		),
		/** Says why retrospective `request` ended without a report. */
		failReport: method(obj({ request: ReportId, why: str() })),
		saveDigest: method(obj(DIGESTED)),
	},
});

/** Session `session`'s copies, on its worker, for the server alone: it decided who may ask. */
export const Copies = autoretroPlugin.remote("copies", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		/** Has a copy of the main conversation write the report of `request`; answers once the copy is made. */
		start: method(obj({ request: ReportId })),
	},
});
