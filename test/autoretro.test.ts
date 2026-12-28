// The whole way on a real server with real session workers and a scripted model: a click, the agent's retrospective,
// the archive, the digest and the person's decisions; and what must not happen.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type FolderPath,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	owner as machineOwner,
	type PagePerson,
	person,
	refused,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView, EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { type FindingRow, type ReportRow, Retros } from "../contract.ts";
import { SKILL_FILES } from "../skills.generated.ts";
import { pluginCopy } from "./plugin-copy.ts";

const TOOLS = "tools.patricktree__autoretro__tools__";

let plugin: Awaited<ReturnType<typeof pluginCopy>>;
before(async () => {
	plugin = await pluginCopy();
});
after(() => plugin.remove());

let t: TestServer;
let folder: FolderPath;
let owner: PagePerson;
let ann: PagePerson;
let pi: WorkspaceId;
let home: WorkspaceId;

const asServer = <T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>) => t.host.root(fn, context);

beforeEach(async () => {
	folder = ids.folder(await mkdtemp(join(tmpdir(), "autoretro-")));
	t = await testServer({ plugins: [plugin.dir, TEST_MODEL_PROVIDER] }, context);
	owner = await machineOwner(t, context);
	ann = await person(t, { name: "Ann" }, context);
	const by = { kind: "person", person: owner.person } as const;
	({ pi, home } = await asServer(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const { workspace } = await makeWorkspace(
			things,
			Project,
			{ workspace: pi, name: "Home", input: { folder }, by },
			ctx,
		);
		return { pi, home: workspace };
	}));
});

afterEach(async () => {
	await t?.close(context);
	await rm(folder, { recursive: true, force: true });
});

/** A model at Global that answers `script`, one answer a request. */
async function model(script: Parameters<typeof testModelProvider>[1]["script"]): Promise<ModelChoice> {
	const provider = await testModelProvider(t, { workspace: pi, by: owner, script }, context);
	return { provider, model: ids.model("faux-1"), thinking: "off" };
}

async function session(name: string, on: ModelChoice): Promise<SessionId> {
	return asServer(async (ctx) =>
		sessionOf(
			(
				await makeWorkspace(
					await ctx.get(Things, {}),
					SessionWorkspace,
					{ workspace: home, name, input: { model: on }, by: { kind: "person", person: owner.person } },
					ctx,
				)
			).workspace,
		),
	);
}

/** Runs `fn` with `who`'s retros, over a link of theirs as their page has. */
async function asPerson<T>(
	who: PagePerson,
	fn: (retros: Awaited<ReturnType<typeof retrosOf>>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
): Promise<T> {
	const client = await t.client(who, context);
	return client.root(async (ctx) => fn(await retrosOf(ctx), ctx), context);
}
const retrosOf = (ctx: Ctx<PiRoamPrincipal>) => ctx.get(Retros, {});

const archived = (workspace: WorkspaceId) =>
	asServer(
		async (ctx) => (await (await ctx.get(Things, {})).archivedOf({ workspaces: [workspace] }, ctx))[0]?.archived,
	);

/** Session `at`'s main conversation, as its owner reads it. */
async function conversation<T>(
	at: SessionId,
	fn: (feed: Awaited<ReturnType<typeof feedOf>>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
): Promise<T> {
	const client = await t.client(owner, context);
	return client.root(async (ctx) => fn(await feedOf(at, ctx), ctx), context);
}
const feedOf = (session: SessionId, ctx: Ctx<PiRoamPrincipal>) =>
	ctx.get(AgentConversation, { session, conversation: ROOT_MAIN });

/** Everything said in session `at`, tool results among it. */
const said = (at: SessionId) =>
	conversation(at, async (feed, ctx) => {
		const { items } = await withTicks(feed, "read")!.entries({ limit: 100 }, ctx);
		return (items as EntryRecord[])
			.flatMap((entry) => entry.model ?? [])
			.flatMap(({ content }): { type: string; text?: string }[] =>
				typeof content === "string" ? [{ type: "text", text: content }] : content,
			)
			.map(({ text }) => text ?? "")
			.join("\n");
	});

/** Waits until session `at` gave `count` final answers. */
const answered = (at: SessionId, count: number) =>
	conversation(at, async (feed, ctx) => {
		await until(
			withTicks(feed, "read")!.view,
			(view) =>
				((view as ConversationView | null)?.entries ?? []).filter(({ kind, model }) => {
					const message = kind === "pi.assistant" ? model?.[0] : undefined;
					return message?.role === "assistant" && message.stopReason === "stop";
				}).length >= count,
			within(`${count} answers`, ctx),
		);
	});

const say = (at: SessionId, words: string) =>
	conversation(at, (feed, ctx) =>
		withTicks(feed, "send")!.submit({ parts: [words], whenBusy: "followUp", requestId: words }, ctx),
	);

const isPrivate = (at: SessionId) =>
	asServer(async (ctx) => {
		const info = await until((await ctx.get(Workspace, { workspace: at })).info, () => true, ctx);
		return info.present && info.private;
	});

const script = (code: string) => callAnswer("codemode", { code });
const SAVE = script(`return await ${TOOLS}save_report({ report: "## Lint\\n\\nTurn it on.", candidates: 1 });`);
const ARCHIVE = script("return await tools.pi__sessions__session__archive({});");

describe("Archive & Retrospect", () => {
	it("gives the agent the skills, saves its report for the person alone, then archives the session", async () => {
		const on = await model([script(`return await ${TOOLS}brief({});`), SAVE, ARCHIVE, "Saved."]);
		const at = await session("Fix login", on);
		await asPerson(owner, async (retros, ctx) => {
			await retros.start({ session: at }, ctx);
			const { rows } = await until(
				retros.reports,
				(list) => list.rows[0]?.state === "ready",
				within("the report", ctx),
			);
			const [row] = rows as ReportRow[];
			assert.deepEqual([row!.sessionName, row!.candidates, row!.folder !== ""], ["Fix login", 1, true]);
			// The skill reached the model whole, to its last words.
			const got = await said(at);
			for (const { text } of SKILL_FILES) assert.ok(got.includes(text.trim()));
			assert.equal((await retros.read({ report: row!.report }, ctx)).text, "## Lint\n\nTurn it on.");
			await until(retros.waiting, (count) => count === 1, within("the count", ctx));
			await asPerson(ann, async (hers, herCtx) => {
				await until(hers.waiting, (count) => count === 0, within("her count", herCtx));
				await refused(hers.read({ report: row!.report }, herCtx), "invalid", "gone");
			});
		});
		for (let tries = 0; tries < 100 && (await archived(at)) !== true; tries++)
			await new Promise((done) => setTimeout(done, 100));
		assert.equal(await archived(at), true);
	});

	it("leaves the session and says it still runs when the agent saves nothing", async () => {
		const at = await session("Broken", await model(["I could not do it."]));
		await asPerson(owner, async (retros, ctx) => {
			await retros.start({ session: at }, ctx);
			await until(retros.reports, (list) => list.rows[0]?.state === "running", within("the request", ctx));
			// Asked again, the first request is taken back: one stands.
			await retros.start({ session: at }, ctx);
			assert.equal((await until(retros.reports, () => true, ctx)).rows.length, 1);
		});
		await answered(at, 2);
		assert.equal(await archived(at), false);
	});

	it("needs no digest for a report that found nothing", async () => {
		const empty = script(`return await ${TOOLS}save_report({ report: "Nothing to improve.", candidates: 0 });`);
		const at = await session("Smooth", await model([empty, "Done."]));
		await asPerson(owner, async (retros, ctx) => {
			await retros.start({ session: at }, ctx);
			await until(retros.reports, (list) => list.rows[0]?.state === "digested", within("the report", ctx));
			await until(retros.waiting, (count) => count === 0, within("the count", ctx));
			await refused(retros.digest({}, ctx), "invalid", "nothingToDigest");
		});
	});

	it("refuses who may not write to the session, and a place that is no session", async () => {
		const at = await session("Not hers", await model(["Hi."]));
		await asPerson(ann, async (retros, ctx) =>
			refused(retros.start({ session: at }, ctx), "forbidden", "mayNotSend"),
		);
		await asPerson(owner, async (retros, ctx) =>
			refused(retros.start({ session: sessionOf(home) }, ctx), "forbidden", "mayNotSend"),
		);
	});
});

describe("Digest", () => {
	/** A report of the owner's, from a session of its own. */
	async function reported(name: string): Promise<void> {
		const at = await session(name, await model([SAVE, "Saved."]));
		await asPerson(owner, async (retros, ctx) => {
			await retros.start({ session: at }, ctx);
			await until(
				retros.reports,
				(list) => list.rows.some((row) => row.sessionName === name && row.state === "ready"),
				within(name, ctx),
			);
		});
	}

	/** The digest an agent makes of every report into one finding, the known one where there is one. */
	const digestCode = `
		const brief = await ${TOOLS}brief({});
		const reports = JSON.parse(brief.split("<reports>")[1].split("</reports>")[0]).map(({ report }) => report);
		const [known] = await ${TOOLS}findings({});
		const texts = await Promise.all(reports.map((report) => ${TOOLS}report({ report })));
		if (texts.some((text) => !text.startsWith("## Lint"))) throw new Error("not the reports");
		return await ${TOOLS}save_digest(known
			? { added: [], again: [{ finding: known.finding, reports }], fixed: [] }
			: { added: [{ title: "Lint for floating promises", area: "automated checks", severity: "high",
				where: "acme-web", proposal: "Turn the rule on.", reports }], again: [], fixed: [] });`;

	async function digest(): Promise<FindingRow> {
		const on = await model([script(digestCode), "Digested."]);
		return asPerson(owner, async (retros, ctx) => {
			const { session: at } = await retros.digest({ model: on }, ctx);
			assert.equal((await until(retros.digesting, (now) => now !== null, within("the digest", ctx))) as string, at);
			await until(retros.digesting, (now) => now === null, within("its end", ctx));
			const { rows } = await until(retros.findings, (list) => list.rows.length > 0, within("a finding", ctx));
			assert.equal(rows.length, 1);
			const reports = await until(retros.reports, () => true, ctx);
			assert.ok(reports.rows.every((row) => row.state === "digested"));
			return rows[0]!;
		});
	}

	const decide = (row: FindingRow, status: FindingRow["status"]) =>
		asPerson(owner, (retros, ctx) => retros.decide({ finding: row.finding, status }, ctx));

	it("merges reports into a finding, brings a watched one back, and leaves a dismissed one hidden", async () => {
		await reported("One");
		await reported("Two");
		const first = await digest();
		assert.deepEqual([first.status, first.reports.length, first.cameBack], ["open", 2, false]);

		await decide(first, "watching");
		await reported("Three");
		const second = await digest();
		assert.deepEqual([second.finding, second.status, second.reports.length], [first.finding, "open", 3]);
		assert.equal(second.cameBack, true);

		await decide(second, "dismissed");
		await reported("Four");
		const third = await digest();
		assert.deepEqual([third.status, third.reports.length], ["dismissed", 4]);
	});

	it("runs in a Private session, and can save nothing once it was discarded", async () => {
		await reported("One");
		// Reads, waits to be discarded, then tries to save.
		const on = await model([
			script(`await new Promise((done) => done()); return (await ${TOOLS}brief({})).length;`),
			"Read.",
			script(`return await ${TOOLS}save_digest({ added: [], again: [], fixed: [] });`),
			"It was refused.",
		]);
		const at = await asPerson(owner, async (retros, ctx) => {
			const { session: at } = await retros.digest({ model: on }, ctx);
			await answered(at, 1);
			await retros.discardDigest(ctx);
			await until(retros.digesting, (now) => now === null, within("its end", ctx));
			return at;
		});
		assert.equal(await isPrivate(at), true);
		await say(at, "Save it anyway.");
		await answered(at, 2);
		assert.match(await said(at), /no digest is under way/);
		await asPerson(owner, async (retros, ctx) => {
			assert.equal((await until(retros.findings, () => true, ctx)).rows.length, 0);
			// Its report waits again.
			await until(retros.waiting, (count) => count === 1, within("the count", ctx));
		});
	});

	it("refuses a person who may make no session in Global", async () => {
		const bea = await person(t, { name: "Bea", in: [home] }, context);
		const at = await session("Shared", await model([SAVE, "Saved."]));
		await asPerson(bea, async (retros, ctx) => {
			await retros.start({ session: at }, ctx);
			await until(retros.waiting, (count) => count === 1, within("her report", ctx));
			await refused(retros.digest({}, ctx), "forbidden", "mayNotMake");
		});
	});
});

it("lets nobody but a person have retros", async () => {
	await assert.rejects(asServer(async (ctx) => (await ctx.get(Retros, {})).discardDigest(ctx)));
});
