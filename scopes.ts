// The inbox by project: what holds for all of them first, then each project by name, then what is in none.

import { PI_WORKSPACE, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { FindingRow, ReportRow } from "./contract.ts";

/** One project's part of the inbox, `name` its name when its newest row was written; or what holds for all projects. */
export type Scope = {
	readonly everywhere: boolean;
	readonly project: WorkspaceId;
	readonly name: string;
	readonly reports: readonly ReportRow[];
	readonly findings: readonly FindingRow[];
};

/** `reports` (the newest first) and `findings` by project; a project without either isn't there. */
export function scopesOf(reports: readonly ReportRow[], findings: readonly FindingRow[]): Scope[] {
	const names = new Map<WorkspaceId, string>();
	for (const { project, projectName } of [...reports, ...findings.filter((row) => !row.everywhere)])
		if (!names.has(project)) names.set(project, projectName);
	const projects = [...names]
		.sort(
			([a, one], [b, other]) =>
				Number(a === PI_WORKSPACE) - Number(b === PI_WORKSPACE) || one.localeCompare(other) || a.localeCompare(b),
		)
		.map(([project, name]) => ({
			everywhere: false,
			project,
			name,
			reports: reports.filter((row) => row.project === project),
			findings: findings.filter((row) => !row.everywhere && row.project === project),
		}));
	const shared = findings.filter((row) => row.everywhere);
	if (shared.length === 0) return projects;
	return [{ everywhere: true, project: PI_WORKSPACE, name: "", reports: [], findings: shared }, ...projects];
}
