// Each tool the agents are told of has a switch by the name Pi Roam looks for.
import assert from "node:assert/strict";
import { it } from "node:test";
import { agentTool, type EpochMs } from "@earendil-works/pi-roam/v1";
import { archiveBrief, copyBrief, digestBrief, headings } from "../brief.ts";
import { AUTORETRO_TOOLS, AutoretroToolsKind, type ReportId } from "../contract.ts";

const RETRO = { kind: "retro" as const, request: "r" as ReportId, earlier: [] };

it("names every tool in a brief, and no other", () => {
	const told = `${archiveBrief(RETRO)}${digestBrief({ kind: "digest", project: "acme-web", reports: [] })}`;
	const prefix = agentTool(AutoretroToolsKind.name, "x").slice(0, -1);
	const named = new Set([...told.matchAll(new RegExp(`${prefix}(\\w+)`, "g"))].map(([, name]) => name));
	assert.deepEqual([...named].sort(), AUTORETRO_TOOLS.filter((name) => name !== "brief").sort());
});

it("counts a report's candidates by its headings, not by what its code blocks hold", () => {
	const report = "# Retro\n\n## One\n\n```md\n## Not one\n```\n\n### Detail\n\n````\n```\n## Nor this\n````\n\n## Two";
	assert.deepEqual(headings(report), ["## One", "## Two"]);
	assert.deepEqual(headings("Nothing to improve."), []);
});

it("shows earlier reports whole as far as they fit, and of older ones the headings", () => {
	const at = 1_700_000_000_000 as EpochMs;
	const long = `## Old\n\n${"x".repeat(12_000)}`;
	const brief = copyBrief({
		...RETRO,
		earlier: [
			{ endedAt: at, text: "## New\n\nWhole." },
			{ endedAt: at, text: long },
		],
	});
	assert.ok(brief.includes("## New\n\nWhole."));
	assert.ok(brief.includes("## Old\n</earlier-report>"));
	assert.ok(!copyBrief(RETRO).includes("earlier-report"));
});
