// How a digest's word on a finding joins what is known of it. A person's decision outlives every digest: a dismissed
// finding stays dismissed, and a watched one opens again only when a report has it that didn't before.

import type { EpochMs, Static } from "@earendil-works/pi-roam/v1";
import type { FindingRow } from "./contract.ts";
import type { FoundAgain } from "./own.ts";

/** What a known finding is after a digest found it again as `given`, at `now`. */
export function merged(known: FindingRow, given: Static<typeof FoundAgain>, now: EpochMs): FindingRow {
	const reports = [...new Set([...known.reports, ...given.reports])];
	const back = known.status === "watching" && reports.length > known.reports.length;
	return {
		...known,
		severity: given.severity ?? known.severity,
		proposal: given.proposal ?? known.proposal,
		reports,
		status: back ? "open" : known.status,
		cameBack: known.cameBack || back,
		updatedAt: now,
	};
}

const WEIGHT = { high: 0, medium: 1, low: 2 } as const;

/** Findings by what to do first: the severe before the mild, then those most reports have, then the latest changed. */
export function ranked(findings: readonly FindingRow[]): FindingRow[] {
	return [...findings].sort(
		(a, b) =>
			WEIGHT[a.severity] - WEIGHT[b.severity] || b.reports.length - a.reports.length || b.updatedAt - a.updatedAt,
	);
}
