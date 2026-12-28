// Each tool the agents are told of has a switch by the name Pi Roam looks for.
import assert from "node:assert/strict";
import { it } from "node:test";
import { agentTool } from "@earendil-works/pi-roam/v1";
import { digestBrief, retroBrief } from "../brief.ts";
import { AUTORETRO_TOOLS, AutoretroToolsKind } from "../contract.ts";

it("names every tool in a brief, and no other", () => {
	const told = `${retroBrief()}${digestBrief({ kind: "digest", reports: [] })}`;
	const prefix = agentTool(AutoretroToolsKind.name, "x").slice(0, -1);
	const named = new Set([...told.matchAll(new RegExp(`${prefix}(\\w+)`, "g"))].map(([, name]) => name));
	assert.deepEqual([...named].sort(), AUTORETRO_TOOLS.filter((name) => name !== "brief").sort());
});
