// What a digest may change of a known finding, and the order findings show in.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { EpochMs } from "@earendil-works/pi-roam/v1";
import type { FindingId, FindingRow, ReportId, ReportRow } from "../contract.ts";
import { merged, ranked, sessionsOf } from "../merge.ts";

const report = (id: string) => id as ReportId;
const at = (time: number) => time as EpochMs;

function finding(over: Partial<FindingRow> = {}): FindingRow {
	return {
		finding: "f" as FindingId,
		title: "Lint for floating promises",
		area: "automated checks",
		severity: "medium",
		where: "acme-web",
		proposal: "Turn the rule on.",
		status: "open",
		cameBack: false,
		reports: [report("a")],
		updatedAt: at(1),
		...over,
	};
}

const again = (reports: string[], over = {}) => ({ finding: "f" as FindingId, reports: reports.map(report), ...over });

it("joins the reports, each once, and keeps what a digest leaves out", () => {
	const after = merged(finding(), again(["a", "b"], { severity: "high" }), at(2));
	assert.deepEqual([after.reports, after.severity, after.updatedAt], [["a", "b"], "high", 2]);
	assert.equal(after.proposal, "Turn the rule on.");
});

it("keeps a dismissed finding dismissed, whatever reports have it", () => {
	const after = merged(finding({ status: "dismissed" }), again(["b"]), at(2));
	assert.deepEqual([after.status, after.cameBack], ["dismissed", false]);
});

it("opens a watched finding again only for a report it didn't have", () => {
	const watched = finding({ status: "watching" });
	assert.equal(merged(watched, again(["a"]), at(2)).status, "watching");
	const back = merged(watched, again(["b"]), at(2));
	assert.deepEqual([back.status, back.cameBack], ["open", true]);
});

it("ranks by severity, then by how many reports have it", () => {
	const often = finding({ title: "often", reports: [report("a"), report("b")] });
	const once = finding({ title: "once", updatedAt: at(9) });
	const severe = finding({ title: "severe", severity: "high" });
	const mild = finding({ title: "mild", severity: "low", reports: ["a", "b", "c"].map(report) });
	assert.deepEqual(
		ranked([mild, once, often, severe], []).map(({ title }) => title),
		["severe", "often", "once", "mild"],
	);
});

it("counts a session with two reports once, and a removed report for itself", () => {
	const of = (id: string, session: string) => ({ report: report(id), session }) as ReportRow;
	const seen = finding({ reports: ["a", "b", "c", "gone"].map(report) });
	assert.equal(sessionsOf(seen, [of("a", "one"), of("b", "one"), of("c", "two")]), 3);
});
