// What only this plugin's server and workers share: a session's desk, where its agent reads what it was asked for and
// saves what it wrote.

import { arr, EpochMs, int, lit, method, obj, opt, Server, SessionId, str, union } from "@earendil-works/pi-roam/v1";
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

/** A finding earlier digests made, as the next one matches against it: without its proposal, as there may be many. */
export const KnownFinding = obj({
	finding: FindingId,
	title: FINDING.title,
	area: FINDING.area,
	severity: FINDING.severity,
	where: FINDING.where,
	status: FindingStatus,
	reports: int({ min: 0 }),
});

/** An earlier report of the same session, so that the next one says only what is new. */
export const EarlierReport = obj({ endedAt: EpochMs, text: str() });

/**
 * What session `session` was asked for: nothing, a retrospective of itself (`request`: the newest one asked for;
 * `earlier`: what those who ask have of it already, the newest first), or a digest of reports.
 */
export const Task = union([
	obj({ kind: lit("none") }),
	obj({ kind: lit("retro"), request: ReportId, earlier: arr(EarlierReport) }),
	obj({ kind: lit("digest"), reports: arr(DigestReport) }),
]);

const FromReports = arr(ReportId, { min: 1, max: DIGEST_MAX });

/** A finding no digest had yet. */
export const NewFinding = obj({ ...FINDING, reports: FromReports });

/** A known finding that reports of this digest have too; what is left out stays as it is. */
export const FoundAgain = obj({
	finding: FindingId,
	severity: opt(FINDING.severity),
	proposal: opt(FINDING.proposal),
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
	version: 2, // earlier reports, and saving one request's
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		task: method(obj({}), Task),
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
		saveDigest: method(obj(DIGESTED)),
	},
});
