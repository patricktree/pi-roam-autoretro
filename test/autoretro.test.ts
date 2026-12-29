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
	idOf,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { ConversationKey, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { SubagentToolsKind } from "@earendil-works/pi-roam/v1/subagents";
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

async function session(name: string, on: ModelChoice, workspace = home): Promise<SessionId> {
	return asServer(async (ctx) =>
		sessionOf(
			(
				await makeWorkspace(
					await ctx.get(Things, {}),
					SessionWorkspace,
					{ workspace, name, input: { model: on }, by: { kind: "person", person: owner.person } },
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
	of: ConversationKey = ROOT_MAIN,
): Promise<T> {
	const client = await t.client(owner, context);
	return client.root(async (ctx) => fn(await feedOf(at, of, ctx), ctx), context);
}
const feedOf = (session: SessionId, conversation: ConversationKey, ctx: Ctx<PiRoamPrincipal>) =>
	ctx.get(AgentConversation, { session, conversation });

/** Everything said in conversation `of` of session `at`, tool results among it: all, or those with `role` alone. */
const said = (at: SessionId, of: ConversationKey = ROOT_MAIN, role?: string) =>
	conversation(
		at,
		async (feed, ctx) => {
			const { items } = await withTicks(feed, "read")!.entries({ limit: 100 }, ctx);
			return (items as EntryRecord[])
				.flatMap((entry) => entry.model ?? [])
				.filter((message) => role === undefined || message.role === role)
				.flatMap(({ content }): { type: string; text?: string }[] =>
					typeof content === "string" ? [{ type: "text", text: content }] : content,
				)
				.map(({ text }) => text ?? "")
				.join("\n");
		},
		of,
	);
const results = (at: SessionId, of: ConversationKey = ROOT_MAIN) => said(at, of, "toolResult");

/** Session `at`'s agent thing. */
async function agentOf(at: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	const things = await ctx.get(ThingsList, { workspace: at, kind: AgentKind.name, from: "" });
	const [row] = (await until(things.list, (list) => list.rows.length > 0, ctx)).rows;
	return ctx.get(AgentKind.contract, { workspace: at, thing: idOf(AgentKind, row!)! });
}

/** The copies session `at` made that are put away. */
const subagents = (at: SessionId) =>
	asOwner(async (ctx) => {
		const agent = await agentOf(at, ctx);
		// Put away once it answered, a moment after its report was saved.
		return (await until(agent.archivedSubagents, (list) => list.rows.length > 0, within("the copy put away", ctx)))
			.rows;
	});
const asOwner = async <T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>) =>
	(await t.client(owner, context)).root(fn, context);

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
		withTicks(feed, "send")!.submit({ parts: [words], whenBusy: "followUp", requestId: uuidv7() }, ctx),
	);

const isPrivate = (at: SessionId) =>
	asServer(async (ctx) => {
		const info = await until((await ctx.get(Workspace, { workspace: at })).info, () => true, ctx);
		return info.present && info.private;
	});

const script = (code: string) => callAnswer("codemode", { code });
const SAVE = script(`return await ${TOOLS}save_report({ report: "## Lint\\n\\nTurn it on." });`);
const ARCHIVE = script("return await tools.pi__sessions__session__archive({});");

describe("Archive & Retrospect", () => {
	it("gives the agent the skills, saves its report for the person alone, then archives the session", async () => {
		const on = await model([script(`return await ${TOOLS}brief({});`), SAVE, ARCHIVE, "Saved."]);
		const at = await session("Fix login", on);
		await asPerson(owner, async (retros, ctx) => {
			await retros.start({ session: at, archive: true }, ctx);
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
			await retros.start({ session: at, archive: true }, ctx);
			await until(retros.reports, (list) => list.rows[0]?.state === "running", within("the request", ctx));
			// Asked again, the first request is taken back: one stands.
			await retros.start({ session: at, archive: true }, ctx);
			assert.equal((await until(retros.reports, () => true, ctx)).rows.length, 1);
		});
		await answered(at, 2);
		assert.equal(await archived(at), false);
	});

	it("needs no digest for a report that found nothing", async () => {
		const empty = script(`return await ${TOOLS}save_report({ report: "Nothing to improve." });`);
		const at = await session("Smooth", await model([empty, "Done."]));
		await asPerson(owner, async (retros, ctx) => {
			await retros.start({ session: at, archive: true }, ctx);
			await until(retros.reports, (list) => list.rows[0]?.state === "digested", within("the report", ctx));
			await until(retros.waiting, (count) => count === 0, within("the count", ctx));
			await refused(retros.digest({ project: home }, ctx), "invalid", "nothingToDigest");
		});
	});

	it("refuses who may not write to the session, and a place that is no session", async () => {
		const at = await session("Not hers", await model(["Hi."]));
		await asPerson(ann, async (retros, ctx) =>
			refused(retros.start({ session: at, archive: true }, ctx), "forbidden", "mayNotSend"),
		);
		await asPerson(owner, async (retros, ctx) =>
			refused(retros.start({ session: sessionOf(home), archive: true }, ctx), "forbidden", "mayNotSend"),
		);
	});
});

describe("Retrospect", () => {
	/**
	 * One script for both conversations: the scripted model answers by how many answers it sees, so it gives a copy what
	 * it gives the original. Only the original may spawn; the copy does `copy` instead.
	 */
	const inCopy = (copy: string) =>
		script(`if ("pi__subagents__tools__spawn" in tools) return "in the original"; ${copy}`);
	const HISTORY = inCopy(
		'return JSON.stringify(await tools.pi__context__tools__read({ mode: "range", from: 1, limit: 50 }));',
	);
	const SLOW = inCopy('return await tools.bash({ command: "sleep 3" });');
	const FOUND = "## Lint\n\nTurn it on.";
	const start = (at: SessionId) =>
		asPerson(owner, (retros, ctx) => retros.start({ session: at, archive: false }, ctx));
	/** Waits until `count` of the owner's reports ended and gives them with their texts, the newest first. */
	const ended = (count: number) =>
		asPerson(owner, async (retros, ctx) => {
			const { rows } = await until(
				retros.reports,
				(list) => list.rows.filter((row) => row.state !== "running").length === count,
				within(`${count} reports`, ctx),
			);
			return Promise.all(
				rows.map(async (row) => ({ ...row, text: (await retros.read({ report: row.report }, ctx)).text })),
			);
		});
	/** Waits for a copy of session `at` that works, and gives its conversation. */
	const working = (at: SessionId) =>
		asOwner(async (ctx) => {
			const { rows } = await until(
				(await agentOf(at, ctx)).subagents,
				(list) => list.rows[0]?.run.kind === "busy",
				within("a working copy", ctx),
			);
			return rows[0]!.conversation;
		});
	async function talked(name: string, on: ModelChoice): Promise<SessionId> {
		const at = await session(name, on);
		await say(at, "Hi.");
		await answered(at, 1);
		return at;
	}

	it("has a copy write the report on the session's model, and leaves the conversation as it was", async () => {
		const on = await model(["Hello.", FOUND]);
		const at = await talked("Long one", on);
		const before = await said(at);
		await start(at);
		const [report] = await ended(1);
		assert.deepEqual([report!.state, report!.text, report!.candidates], ["ready", FOUND, 1]);
		const [copy] = await subagents(at);
		assert.deepEqual([copy!.forked, copy!.model], [true, on]);
		const copied = await said(at, copy!.conversation);
		assert.ok(copied.startsWith(before), "knows the conversation, its last answer too");
		for (const { text } of SKILL_FILES) assert.ok(copied.includes(text.trim()), "the skills, whole");
		assert.equal(await said(at), before);
		assert.equal(await archived(at), false);
	});

	it("lets the session go on while the copy writes, and refuses a second retrospective until then", async () => {
		const at = await talked("Busy", await model(["Hello.", SLOW, FOUND]));
		await start(at);
		await working(at);
		await say(at, "Meanwhile.");
		await answered(at, 2);
		await asPerson(owner, async (retros, ctx) => {
			assert.equal((await until(retros.reports, () => true, ctx)).rows[0]!.state, "running");
			await refused(retros.start({ session: at, archive: false }, ctx), "invalid", "runsAlready");
		});
		assert.equal((await ended(1))[0]!.text, FOUND);
	});

	it("goes on after a restart of the server", async () => {
		const at = await talked("Restarted", await model(["Hello.", SLOW, FOUND]));
		await start(at);
		await working(at);
		t = await t.restart(context);
		assert.equal((await ended(1))[0]!.text, FOUND);
		assert.equal((await subagents(at)).length, 1);
	});

	it("tells the inbox when a person stops the copy", async () => {
		const at = await talked("Stopped", await model(["Hello.", SLOW, FOUND]));
		await start(at);
		const copy = await working(at);
		await conversation(at, (feed, ctx) => withTicks(feed, "stop")!.abort(ctx), copy);
		const [report] = await ended(1);
		assert.deepEqual([report!.state, report!.text], ["failed", "It was stopped."]);
		await asPerson(owner, async (retros, ctx) => {
			await until(retros.waiting, (count) => count === 0, within("the count", ctx));
			await refused(retros.digest({ project: home }, ctx), "invalid", "nothingToDigest");
		});
	});

	it("shows the next retrospective what the one before found", async () => {
		const at = await talked("Twice", await model(["Hello.", FOUND]));
		await start(at);
		await ended(1);
		await start(at);
		await ended(2);
		await asOwner(async (ctx) =>
			until((await agentOf(at, ctx)).archivedSubagents, (list) => list.rows.length === 2, within("both", ctx)),
		);
		const briefs = await Promise.all((await subagents(at)).map(({ conversation }) => said(at, conversation)));
		assert.equal(briefs.filter((text) => text.includes("<earlier-report")).length, 1);
	});

	it("lets the copy read what was compacted", async () => {
		const at = await session("Compacted", await model(["Hello.", HISTORY, FOUND, HISTORY, FOUND]));
		await say(at, "The secret word is xylophone.");
		await answered(at, 1);
		await say(at, "Go on.");
		await answered(at, 2);
		await asOwner(async (ctx) => {
			const agent = withTicks(await agentOf(at, ctx), "configure")!;
			await agent.setCompaction({ conversation: ROOT_MAIN, compaction: { keepRecentTokens: 1 } }, ctx);
		});
		await conversation(at, (feed, ctx) => withTicks(feed, "configure")!.compact({}, ctx));
		await conversation(at, (feed, ctx) =>
			until(
				withTicks(feed, "read")!.view,
				(view) => /pi\.compaction"/.test(JSON.stringify(view)),
				within("the compaction", ctx),
			),
		);
		await start(at);
		await ended(1);
		const [copy] = await subagents(at);
		assert.match(await results(at, copy!.conversation), /secret word is xylophone/);
	});

	it("works where agents may start no subagents, and refuses a session with nothing in it", async () => {
		await asOwner(async (ctx) => {
			const things = await ctx.get(ThingsList, { workspace: pi, kind: SubagentToolsKind.name, from: "" });
			const [row] = (await until(things.list, (list) => list.rows.length > 0, ctx)).rows;
			const kind = await ctx.get(SubagentToolsKind.contract, {
				workspace: pi,
				thing: idOf(SubagentToolsKind, row!)!,
			});
			await withTicks(kind, "edit")!.set({ enabled: false }, ctx);
		});
		const on = await model(["Hello.", FOUND]);
		const empty = await session("Empty", on);
		await asPerson(owner, async (retros, ctx) => {
			await refused(retros.start({ session: empty, archive: false }, ctx), "invalid", "nothingYet");
			assert.equal((await until(retros.reports, () => true, ctx)).rows.length, 0);
		});
		await start(await talked("Alone", on));
		assert.equal((await ended(1))[0]!.text, FOUND);
	});
});

describe("Digest", () => {
	/** A report of the owner's, from a session of its own in `workspace`. */
	async function reported(name: string, workspace = home): Promise<void> {
		const at = await session(name, await model([SAVE, "Saved."]), workspace);
		await asPerson(owner, async (retros, ctx) => {
			await retros.start({ session: at, archive: true }, ctx);
			await until(
				retros.reports,
				(list) => list.rows.some((row) => row.sessionName === name && row.state === "ready"),
				within(name, ctx),
			);
		});
	}

	/** Another project, with a folder of its own. */
	const otherProject = () =>
		asServer(async (ctx) => {
			const by = { kind: "person", person: owner.person } as const;
			const input = { folder: ids.folder(await mkdtemp(join(folder, "other-"))) };
			return (
				await makeWorkspace(await ctx.get(Things, {}), Project, { workspace: pi, name: "Other", input, by }, ctx)
			).workspace;
		});

	/** What an agent does that reads every report, then runs `then` over `reports`, `known` and `text` of the brief. */
	const digesting = (then: string) =>
		script(`const text = await ${TOOLS}brief({});
			const reports = JSON.parse(text.split("<reports>")[1].split("</reports>")[0]).map(({ report }) => report);
			const known = await ${TOOLS}findings({});
			const texts = await Promise.all(reports.map((report) => ${TOOLS}report({ report })));
			if (texts.some((text) => !text.startsWith("## Lint"))) throw new Error("not the reports");
			const said = { title: "Lint for floating promises", area: "automated checks", severity: "high",
				where: "acme-web", proposal: "Turn the rule on.", everywhere: false, reports };
			${then}`);
	/** Every report into one finding, the first known one where there is one. */
	const ONE = `return await ${TOOLS}save_digest(known[0]
		? { added: [], again: [{ finding: known[0].finding, reports }], fixed: [] }
		: { added: [said], again: [], fixed: [] });`;

	/** Digests `project`'s reports as `then` says, and gives the session it ran in and all findings. */
	async function digested(project: WorkspaceId, then: string, who = owner) {
		const on = await model([digesting(then), "Digested."]);
		return asPerson(who, async (retros, ctx) => {
			const { session: at } = await retros.digest({ project, model: on }, ctx);
			await until(retros.digesting, (now) => now.every((each) => each.session !== at), within("its end", ctx));
			const { rows: reports } = await until(retros.reports, () => true, ctx);
			assert.ok(reports.filter((row) => row.project === project).every((row) => row.state === "digested"));
			return { at, reports, findings: (await until(retros.findings, () => true, ctx)).rows };
		});
	}
	async function digest(): Promise<FindingRow> {
		const { findings } = await digested(home, ONE);
		assert.equal(findings.length, 1);
		return findings[0]!;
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
			const { session: at } = await retros.digest({ project: home, model: on }, ctx);
			await answered(at, 1);
			await retros.discardDigest({ project: home }, ctx);
			await until(retros.digesting, (now) => now.length === 0, within("its end", ctx));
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

	it("takes one project's reports, in a session in that project", async () => {
		const other = await otherProject();
		await reported("Here");
		await reported("There", other);
		await reported("Nowhere", pi);
		const { at, reports, findings } = await digested(
			home,
			`if (!text.includes('reports of project "Home"')) throw new Error("which project?"); ${ONE}`,
		);
		assert.deepEqual(
			reports.map((row) => [row.sessionName, row.project, row.projectName, row.state]),
			[
				["Nowhere", PI_WORKSPACE, "", "ready"],
				["There", other, "Other", "ready"],
				["Here", home, "Home", "digested"],
			],
		);
		assert.deepEqual(
			findings.map((row) => [row.project, row.projectName, row.everywhere, row.reports.length]),
			[[home, "Home", false, 1]],
		);
		const place = await asServer(async (ctx) =>
			until((await ctx.get(Workspace, { workspace: at })).info, () => true, ctx),
		);
		assert.equal(place.parent, home);

		const none = await digested(
			PI_WORKSPACE,
			`return await ${TOOLS}save_digest({ added: [said], again: [], fixed: [] });`,
		);
		assert.deepEqual(none.findings.map((row) => row.projectName).sort(), ["", "Home"]);
	});

	it("shows other projects' findings by title, and one that is in two holds for all", async () => {
		const other = await otherProject();
		await reported("Here");
		const [first] = (await digested(home, ONE)).findings;
		await reported("There", other);
		// It can't say that another project's is fixed, and a refused save changes nothing.
		const { findings } = await digested(
			other,
			`const [{ finding, scope, where, project }] = known;
			if (scope !== "elsewhere" || where !== "" || project !== "Home") throw new Error("shown too much");
			let refused = false;
			try { await ${TOOLS}save_digest({ added: [], again: [], fixed: [finding] }); } catch { refused = true; }
			if (!refused) throw new Error("not refused");
			${ONE}`,
		);
		assert.deepEqual(
			findings.map((row) => [row.finding, row.everywhere, row.project, row.reports.length]),
			[[first!.finding, true, PI_WORKSPACE, 2]],
		);
	});

	it("doesn't show a finding that was dismissed in another project", async () => {
		const other = await otherProject();
		await reported("Here");
		const [first] = (await digested(home, ONE)).findings;
		await decide(first!, "dismissed");
		await reported("There", other);
		const { findings } = await digested(other, ONE);
		assert.deepEqual(findings.map((row) => [row.projectName, row.status]).sort(), [
			["Home", "dismissed"],
			["Other", "open"],
		]);
	});

	it("needs a place where its person may make a session: the project, or Global", async () => {
		const bea = await person(t, { name: "Bea", in: [home] }, context);
		const cleo = await person(t, { name: "Cleo", in: [home], role: "participant" }, context);
		for (const who of [bea, cleo]) {
			const at = await session(`Of ${who.name}`, await model([SAVE, "Saved."]));
			await asPerson(who, async (retros, ctx) => {
				await retros.start({ session: at, archive: true }, ctx);
				await until(retros.waiting, (count) => count === 1, within("the report", ctx));
			});
		}
		await asPerson(cleo, async (retros, ctx) =>
			refused(retros.digest({ project: home }, ctx), "forbidden", "mayNotMake"),
		);
		assert.equal((await digested(home, ONE, bea)).findings.length, 1);
	});
});

it("lets nobody but a person have retros", async () => {
	await assert.rejects(asServer(async (ctx) => (await ctx.get(Retros, {})).discardDigest({ project: home }, ctx)));
});
