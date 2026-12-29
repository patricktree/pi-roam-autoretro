// The agents' tools: what a person asked this session for (`brief`), a digest's reports, and saving either result. The
// server answers for this session's own request only.

import {
	agentTool,
	arr,
	bool,
	contribute,
	defineFacet,
	described,
	invalid,
	lit,
	obj,
	opt,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { chord, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	SessionHarness,
	switchedTools,
	switchesTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { archiveBrief, copyBrief, digestBrief, headings } from "./brief.ts";
import { AUTORETRO_TOOLS, AutoretroToolsKind, REPORT_MAX, ReportId } from "./contract.ts";
import { Desk, DIGESTED, KnownFinding } from "./own.ts";
import { autoretroPlugin } from "./plugin.ts";

export default defineFacet((host) => {
	// Registries are read from an object's `self`.
	contribute(host, autoretroPlugin.id("agent"), (part) => {
		const { session } = part.registry(WorkerRuntime).value;
		const harness = part.registry(SessionHarness);

		const brief = defineTool({
			name: agentTool(AutoretroToolsKind.name, "brief"),
			scope: "main",
			description:
				"What a person asked this session for with Archive & Retrospect or Digest, and how to do it, as text. Return it " +
				"from the script whole and read it first. `copy`: what Retrospect's script gives a copy of this conversation.",
			parameters: obj({ copy: opt(bool()) }),
			structuredOutputSchema: union([str(), obj({ request: ReportId, name: str(), task: str() })]),
			replay: "safe",
			execute: async ({ copy }, _api, context) => {
				const task = await chord(async (ctx) => (await ctx.get(Desk, { session })).task({}, ctx), context);
				if (copy === true) {
					if (task.kind !== "retro")
						throw invalid("args", "autoretro: nobody waits for a retrospective of this session any more");
					// Its own name each time: one that failed may still stand.
					const name = `retro ${task.request.slice(-6)}`;
					return answered({ request: task.request, name, task: copyBrief(task) });
				}
				switch (task.kind) {
					case "none":
						return answered(
							"Nothing is left to write: a retrospective or a digest asked for here was saved or taken back. If the " +
								"person's last message asks you to archive this session, do that now.",
						);
					case "retro":
						return answered(archiveBrief(task));
					case "digest":
						return answered(digestBrief(task));
				}
			},
		});

		const report = defineTool({
			name: agentTool(AutoretroToolsKind.name, "report"),
			scope: "main",
			description: "A report of the digest under way here, as Markdown.",
			parameters: obj({ report: described(ReportId, "From the reports that `brief` lists.") }),
			structuredOutputSchema: str(),
			replay: "safe",
			execute: async ({ report }, _api, context) =>
				answered(
					(await chord(async (ctx) => (await ctx.get(Desk, { session })).report({ report }, ctx), context)).text,
				),
		});

		const saveReport = defineTool({
			name: agentTool(AutoretroToolsKind.name, "save-report"),
			scope: "main",
			description: "Saves the retrospective a person asked this session for in their inbox. `brief` first.",
			parameters: obj({
				report: described(str({ min: 1, max: REPORT_MAX }), "The report, in Markdown."),
				request: opt(described(ReportId, "From `brief({ copy: true })`; left out: whoever waits for one here.")),
			}),
			structuredOutputSchema: obj({ saved: lit(true) }),
			execute: async ({ report, request }, api, context) => {
				const candidates = headings(report).length;
				const place = await harness.value?.location(conversationKey(api.conversationId), context);
				const folder = place?.folder ?? "";
				await chord(
					async (ctx) =>
						(await ctx.get(Desk, { session })).saveReport(
							{ report, candidates, folder, ...(request === undefined ? {} : { request }) },
							ctx,
						),
					context,
				);
				return answered({ saved: true as const });
			},
		});

		const findings = defineTool({
			name: agentTool(AutoretroToolsKind.name, "findings"),
			scope: "main",
			description: "The findings earlier digests made, hidden ones too, to match reports against. `brief` first.",
			parameters: obj({}),
			structuredOutputSchema: arr(KnownFinding),
			replay: "safe",
			execute: async (_args, _api, context) =>
				answered(await chord(async (ctx) => (await ctx.get(Desk, { session })).findings({}, ctx), context)),
		});

		const saveDigest = defineTool({
			name: agentTool(AutoretroToolsKind.name, "save-digest"),
			scope: "main",
			description: "Saves the findings of the digest under way here and ends it. `brief` first; call it once.",
			parameters: obj({
				added: described(DIGESTED.added, "Findings no digest had yet."),
				again: described(DIGESTED.again, "Known findings that these reports have too; leave out what stays."),
				fixed: described(DIGESTED.fixed, "Known open findings that turned out to be fixed."),
			}),
			structuredOutputSchema: obj({ saved: lit(true) }),
			execute: async (digested, _api, context) => {
				await chord(async (ctx) => (await ctx.get(Desk, { session })).saveDigest(digested, ctx), context);
				return answered({ saved: true as const });
			},
		});

		switchedTools(part, AutoretroToolsKind, [brief, report, findings, saveReport, saveDigest]);
		switchesTools(part, AutoretroToolsKind, {
			description:
				"Autoretro: a retrospective of this session or a digest of many, only when a person's message asks for it.",
			names: AUTORETRO_TOOLS,
			seed: "Autoretro",
			scope: "main",
		});
	});
});
