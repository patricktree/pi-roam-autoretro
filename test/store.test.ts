// The store of version 0.4.0, from before there were projects, opened by today's code: nothing is lost, and what it holds
// gets its project from its sessions.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	createHost,
	defineFacet,
	type EpochMs,
	type Facet,
	type Host,
	method,
	obj,
	openStore,
	type PiRoamPrincipal,
	Server,
	sqliteBackend,
} from "@earendil-works/pi-roam/v1";
import { callerKey, openNodeSqliteDatabase } from "@earendil-works/pi-roam/v1/server";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import type { FindingId, ReportId } from "../contract.ts";
import { autoretroPlugin } from "../plugin.ts";
import { DigestsV1, FindingsV1, ReportsV1, RetroStore, serveStore } from "../store.ts";

const ANN = ids.person("ann");
const at = 1_700_000_000_000 as EpochMs;
const report = (id: string) => id as ReportId;

const OldStore = autoretroPlugin.local("store", { version: 1, params: {}, members: { fill: method(obj({})) } });
const old = defineFacet((host) => {
	host.serve(OldStore, (_params, self) => {
		const reports = self.table(ReportsV1);
		const digests = self.table(DigestsV1);
		const findings = self.table(FindingsV1);
		return {
			fill: (_args, ctx) =>
				self.tx(async (tx) => {
					for (const [id, session, state] of [
						["a", "one", "ready"],
						["b", "two", "digested"],
						["c", "two", "ready"],
					] as const)
						tx.put(reports, {
							report: report(id),
							person: ANN,
							session: ids.session(session),
							sessionName: session,
							folder: "",
							state,
							candidates: 1,
							text: `text ${id}`,
							startedAt: at,
							endedAt: at,
						});
					for (const [id, has] of [
						["one project", ["b", "c"]],
						["two projects", ["a", "b"]],
						["its report is gone", ["gone"]],
						["no report", []],
					] as const)
						tx.put(findings, {
							finding: id as FindingId,
							person: ANN,
							title: id,
							area: "other",
							severity: "low",
							where: "",
							proposal: "Do it.",
							status: "dismissed",
							cameBack: false,
							reports: has.map(report),
							updatedAt: at,
						});
					tx.put(digests, { session: ids.session("digest"), person: ANN, reports: [report("a")] });
					return null;
				}, ctx),
		};
	});
});

it("keeps what 0.4.0 stored, and places it once its sessions' projects are known", async () => {
	const folder = await mkdtemp(join(tmpdir(), "autoretro-store-"));
	const path = join(folder, "store.db");
	try {
		await on(path, old, async (host) => {
			await (await host.get(OldStore, {}, context)).fill({}, context);
		});
		await on(path, defineFacet(serveStore), async (host) => {
			const store = await host.get(RetroStore, {}, context);
			const person = ANN;
			const all = async () => ({
				reports: (await store.reports.ofPerson.page({ person }, 10, context)).items,
				findings: (await store.findings.ofPerson.page({ person }, 10, context)).items,
			});
			const before = await all();
			assert.equal(before.reports.length, 3);
			assert.ok(before.findings.every((row) => row.status === "dismissed" && row.proposal === "Do it."));
			assert.equal((await store.read({ person, report: report("a") }, context)).text, "text a");

			const sessions = await store.toPlace({ person }, context);
			assert.deepEqual([...sessions].sort(), [ids.session("one"), ids.session("two")].sort());
			const [one, two] = [ids.workspace("p1"), ids.workspace("p2")];
			// Half of it known: the findings wait.
			await store.place(
				{ person, sessions: [{ session: ids.session("one"), project: one, projectName: "One" }] },
				context,
			);
			assert.equal((await store.findings.unplaced.page({ person }, 10, context)).items.length, 4);
			await store.place(
				{ person, sessions: [{ session: ids.session("two"), project: two, projectName: "Two" }] },
				context,
			);

			const after = await all();
			assert.deepEqual(Object.fromEntries(after.reports.map((row) => [row.report, row.projectName])), {
				a: "One",
				b: "Two",
				c: "Two",
			});
			assert.deepEqual(
				Object.fromEntries(after.findings.map((row) => [row.finding, row.everywhere ? "all" : row.projectName])),
				{ "one project": "Two", "two projects": "all", "its report is gone": "", "no report": "" },
			);
			assert.deepEqual(await store.toPlace({ person }, context), []);
			assert.equal((await store.findings.unplaced.page({ person }, 10, context)).items.length, 0);
			assert.equal(await store.waitingIn({ person, project: one }, context), "One");
		});
	} finally {
		await rm(folder, { recursive: true, force: true });
	}
});

/** A host on the store file at `path` with `facet` loaded, for `work`; closed after it. */
async function on(path: string, facet: Facet<PiRoamPrincipal>, work: (host: Host<PiRoamPrincipal>) => Promise<void>) {
	const store = await openStore(sqliteBackend(await openNodeSqliteDatabase(path)), context);
	const host = createHost<PiRoamPrincipal>({
		address: Server(),
		principal: { kind: "server" },
		principalKey: callerKey,
		store,
		onError: (error) => assert.fail(JSON.stringify(error)),
	});
	try {
		await host.load([{ name: "autoretro", facet }], context);
		await work(host);
	} finally {
		await host.close(context);
		await store.close(context);
	}
}
