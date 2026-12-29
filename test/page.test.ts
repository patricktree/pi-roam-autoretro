// The way a person goes, in a real browser: Archive & Retrospect in a session's menu, the count in the sidebar, the
// digest from the inbox, a decision on a finding and a report read. `AUTORETRO_SHOTS` names a folder for the pictures
// the README shows. Skipped where there is no Chrome or Chromium.
import assert from "node:assert/strict";
import { realpath } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	DESKTOP,
	ids,
	openPage,
	owner,
	PHONE,
	TEST_MODEL_PROVIDER,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";
import { pluginCopy } from "./plugin-copy.ts";

const TOOLS = "tools.patricktree__autoretro__tools__";
const script = (code: string) => callAnswer("codemode", { code });

const REPORT = `## A floating promise reached main

**Category**: automated checks

**What happened**: \`saveCart()\` was called without \`await\` in \`packages/api/cart.ts\`. Two test runs failed before the agent found it.

**Proposal**: turn on \`typescript/no-floating-promises\` in \`.oxlintrc.json\`.

**Applies to**: acme-web`;

const FINDINGS = `[
	{ title: "Lint for floating promises", area: "automated checks", severity: "high", everywhere: false, where: "acme-web/.oxlintrc.json",
		proposal: "Turn on the rule, so a forgotten \`await\` fails before the tests do:\\n\\n\`\`\`json\\n{ \\"rules\\": { \\"typescript/no-floating-promises\\": \\"error\\" } }\\n\`\`\`", reports },
	{ title: "Read a failing test before changing the code", area: "global AGENTS.md", severity: "medium", everywhere: true, where: "~/.pi/AGENTS.md",
		proposal: "Add one line: \`When a test fails, read it before you edit.\`", reports: reports.slice(0, 1) },
	{ title: "Tee the dev server's log into a file", area: "information access", severity: "low", everywhere: false, where: "acme-web/package.json",
		proposal: "Pipe \`npm run dev\` through \`tee dev.log\`.", reports: reports.slice(1) },
]`;

it("archives with a retro, digests, and takes decisions", async (test) => {
	const plugin = await pluginCopy();
	const page = await openPage(
		{ plugins: [plugin.dir, TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP },
		context,
	).catch((error: unknown) => {
		if (/chrom/i.test(String(error))) return undefined;
		throw error;
	});
	if (page === undefined) {
		await plugin.remove();
		test.skip("no Chrome or Chromium");
		return;
	}
	const { server, browser } = page;
	const shots = process.env.AUTORETRO_SHOTS;
	const shot = async (name: string) => {
		if (shots !== undefined) await browser.screenshot(join(shots, `${name}.png`));
	};
	try {
		// Every session's model answers from the start: it does what the brief asks for, as an agent does.
		const work = script(`const brief = await ${TOOLS}brief({});
			if (brief.startsWith("# Retrospective")) {
				await ${TOOLS}save_report({ report: ${JSON.stringify(REPORT)} });
				return await tools.pi__sessions__session__archive({});
			}
			const reports = JSON.parse(brief.split("<reports>")[1].split("</reports>")[0]).map(({ report }) => report);
			await ${TOOLS}save_digest({ added: ${FINDINGS}, again: [], fixed: [] });
			return await tools.pi__sessions__session__archive({});`);
		const pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
		const provider = await testModelProvider(
			server,
			{ workspace: pi, by: page.as, script: [work, "Done."] },
			context,
		);
		const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
		const by = { kind: "person", person: page.as.person } as const;
		const { workspace: project } = await server.host.root(
			async (ctx) =>
				makeWorkspace(
					await ctx.get(Things, {}),
					Project,
					{ workspace: pi, name: "acme-web", input: { folder: ids.folder(await realpath(plugin.dir)) }, by },
					ctx,
				),
			context,
		);
		for (const name of ["Checkout rewrite", "Fix flaky cart test"])
			await server.host.root(
				async (ctx) =>
					makeWorkspace(
						await ctx.get(Things, {}),
						SessionWorkspace,
						{ workspace: project, name, input: { model }, by },
						ctx,
					),
				context,
			);

		await page.open("/?app=pi.coding.app");
		const fold = `[data-coding-fold="${project}"]`;
		await browser.wait(`document.querySelector('${fold}') !== null`);
		await browser.click(fold);
		const row = (name: string) =>
			`[...document.querySelectorAll("[data-coding-row]")].find((row) => row.textContent.includes(${JSON.stringify(name)}))`;
		for (const [at, name] of ["Checkout rewrite", "Fix flaky cart test"].entries()) {
			await browser.wait(`${row(name)} !== undefined`);
			await browser.evaluate(`(${row(name)}).setAttribute("data-test-row", "${at}")`);
			await browser.evaluate(
				`document.querySelector('[data-test-row="${at}"]').dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 60, clientY: 160 }))`,
			);
			const item = '[data-coding-action="patricktree.autoretro.archive-and-retro"]';
			await browser.wait(`document.querySelector('${item}') !== null`);
			// Right above Archive, after everything else.
			const actions = await browser.evaluate<string[]>(
				'[...document.querySelectorAll("[data-coding-action]")].map((each) => each.dataset.codingAction)',
			);
			const mine = actions.indexOf("patricktree.autoretro.archive-and-retro");
			assert.match(actions[mine + 1]!, /archive/);
			assert.equal(actions[mine - 1], "patricktree.autoretro.retro");
			if (at === 0) {
				await browser.settled(item);
				await shot("menu");
				// Nothing is said in it yet: Retrospect says so, and the menu stays.
				await browser.click('[data-coding-action="patricktree.autoretro.retro"]');
				await browser.wait('document.body.textContent.includes("Nothing is finished in this session yet")');
			}
			await browser.click(item);
			// Archived once its report is saved: it leaves the sidebar.
			await browser.wait(`${row(name)} === undefined`);
		}
		await browser.wait('document.querySelector("[data-autoretro-waiting]")?.textContent === "2"');

		// One entry in the sidebar, and it opens the inbox.
		const entries =
			'[...document.querySelectorAll("a, button")].filter((each) => each.textContent.trim() === "Retros").length';
		assert.equal(await browser.evaluate(entries), 1);
		await browser.click("[data-coding-thing]");
		await browser.wait('document.querySelectorAll("[data-autoretro-report]").length === 2');
		const scope = `[data-autoretro-scope="${project}"]`;
		assert.equal(await browser.text(`${scope} h2`), "acme-web");
		await browser.wait('document.querySelector("[data-autoretro-digest]:not([disabled])") !== null');
		await shot("reports");
		await browser.click("[data-autoretro-digest]");
		await browser.wait('document.querySelectorAll("[data-autoretro-finding]").length === 3');
		const severities =
			'[...document.querySelectorAll("[data-autoretro-finding]")].map((each) => each.dataset.severity)';
		// What holds for all projects stands first, then the project's own.
		assert.deepEqual(await browser.evaluate(severities), ["medium", "high", "low"]);
		assert.equal(await browser.text("[data-autoretro-scope] h2"), "All projects");
		// The digest's session is archived too: nothing of it stays in the sidebar.
		await browser.wait(`${row("Retro digest")} === undefined`);
		await shot("findings");

		await browser.click('[data-severity="high"] button');
		await browser.wait('document.querySelector("[data-autoretro-sheet] pre, [data-autoretro-sheet] code") !== null');
		await shot("finding");
		await browser.escape();
		await browser.wait('document.querySelector("[data-autoretro-sheet]") === null');

		// Dismiss the mild one: it folds away, the others stay.
		await browser.click('[data-severity="low"] [data-autoretro-dismiss]');
		await browser.wait('document.querySelectorAll("[data-autoretro-finding]").length === 2');
		await browser.wait('document.querySelector("[data-autoretro-waiting]")?.textContent === "2"');

		// A report, from the folded ones.
		await browser.evaluate(
			'[...document.querySelectorAll("button[aria-expanded]")].find((each) => each.textContent.startsWith("Digested")).click()',
		);
		await browser.wait('document.querySelectorAll("[data-autoretro-report]").length === 2');
		await browser.click("[data-autoretro-report] button");
		await browser.wait('document.querySelector("[data-autoretro-sheet]")?.textContent.includes("saveCart()")');
		await shot("report");
		await browser.escape();
		await browser.wait('document.querySelector("[data-autoretro-sheet]") === null');

		await browser.size(PHONE);
		await browser.wait('document.querySelectorAll("[data-autoretro-finding]").length === 2');
		await shot("phone");
		assert.ok(await browser.evaluate("document.documentElement.scrollWidth <= innerWidth"), "fits a phone");
	} finally {
		await page.close(context);
		await plugin.remove();
	}
});
