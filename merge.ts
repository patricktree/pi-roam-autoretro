// How a digest's word on a finding joins what is known of it. A person's decision outlives every digest: a dismissed
// finding stays dismissed, and a watched one opens again only when a report has it that didn't before.

import { type EpochMs, PI_WORKSPACE, type Static, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { FindingRow, ReportRow } from "./contract.ts";
import type { FoundAgain } from "./own.ts";

/**
 * What a known finding is after a digest of project `project` found it again as `given`, at `now`. One of another
 * project is now in two: it holds for all of them.
 */
export function merged(
	known: FindingRow,
	given: Static<typeof FoundAgain>,
	project: WorkspaceId,
	now: EpochMs,
): FindingRow {
	const everywhere = known.everywhere || given.everywhere === true || known.project !== project;
	const reports = [...new Set([...known.reports, ...given.reports])];
	const back = known.status === "watching" && reports.length > known.reports.length;
	return {
		...known,
		severity: given.severity ?? known.severity,
		proposal: given.proposal ?? known.proposal,
		...(everywhere ? EVERYWHERE : {}),
		reports,
		status: back ? "open" : known.status,
		cameBack: known.cameBack || back,
		updatedAt: now,
	};
}

/** What a finding that holds for all projects has of one. */
export const EVERYWHERE = { everywhere: true, project: PI_WORKSPACE, projectName: "" } as const;

const WEIGHT = { high: 0, medium: 1, low: 2 } as const;

/**
 * In how many sessions a finding was seen: a session with two reports counts once. A report that was removed says no
 * more which session it was of, and counts for itself.
 */
export function sessionsOf({ reports: had }: FindingRow, reports: readonly ReportRow[]): number {
	const of = new Map(reports.map(({ report, session }) => [report, session] as const));
	return new Set<string>(had.map((report) => of.get(report) ?? report)).size;
}

/** Findings by what to do first: the severe before the mild, then those of most sessions, then the latest changed. */
export function ranked(findings: readonly FindingRow[], reports: readonly ReportRow[]): FindingRow[] {
	const seen = new Map(findings.map((row) => [row, sessionsOf(row, reports)] as const));
	return [...findings].sort(
		(a, b) => WEIGHT[a.severity] - WEIGHT[b.severity] || seen.get(b)! - seen.get(a)! || b.updatedAt - a.updatedAt,
	);
}
