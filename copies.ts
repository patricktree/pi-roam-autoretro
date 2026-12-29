// Retrospect on a session's worker: a copy of the main conversation writes the report, and that conversation takes no
// part in it: no message in it, no turn of its agent.
//
// The copy is a subagent as Pi Roam's own spawn makes one: a fork owned by a background task of the conversation
// (`Anchor`), registered on the session's agent thing, so it has the main conversation's model and tools, and people
// see it in the subagents' bar, where they can watch and stop it. `Retro` is the stored task that takes it from there
// (register, ask, wait, save, put away), each phase safe to run again: a restart resumes it where it was. Whatever
// ends it without a report is told to the inbox.

import {
	AssistantEntry,
	allow,
	constant,
	contribute,
	deny,
	type FacetHost,
	invalid,
	isChordError,
	type PiRoamPrincipal,
	type RegistryValue,
	reportError,
	type SessionId,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { conversationId, conversationKey, inputDraft } from "@earendil-works/pi-roam/v1/harness";
import {
	type ConversationId,
	chord,
	defineExtension,
	defineTask,
	type EntryId,
	LiveDoc,
	type SettledSubmissionRecord,
	SubmissionSettled,
	type Tx,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	HarnessPlugins,
	HeldThings,
	type Holding,
	type KnownSettings,
	type OpenHarness,
	SessionHarness,
	SessionSettings,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { copyBrief, headings } from "./brief.ts";
import { REPORT_MAX, type ReportId } from "./contract.ts";
import { messages } from "./messages.ts";
import { Copies, Desk } from "./own.ts";
import { autoretroPlugin } from "./plugin.ts";

/** Owns the copy's conversation: completes at once, and stays while what it owns has work. */
const Anchor = defineTask<null, { phase: "done" }, null>({
	name: autoretroPlugin.id("anchor"),
	version: 1,
	initial: () => ({ phase: "done" }),
	phases: {
		done: (_task, runtime, context) =>
			runtime.commit(() => ({ status: "terminal", outcome: { status: "completed", result: null } }), context),
	},
	abort: (_task, runtime, context) =>
		runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
});

type RetroInput = {
	readonly request: ReportId;
	readonly copy: ConversationId;
	readonly name: string;
	/** The entry of the main conversation the copy reads up to. */
	readonly at: EntryId;
	readonly text: string;
};

/** What a copy came to: its report, or why there is none. */
type Came = { readonly report: string } | { readonly failed: string };

type RetroState =
	| { phase: "register" }
	| { phase: "ask" }
	| { phase: "written" }
	| { phase: "save"; came: Came }
	| { phase: "away" };

/** The key of the signal that the copy's run ended. */
const SETTLED = "settled";

type Sources = {
	readonly session: SessionId;
	readonly harness: RegistryValue<OpenHarness | undefined>;
	readonly settings: RegistryValue<SessionSettings | undefined | null>;
	readonly held: RegistryValue<Holding | undefined | null>;
};

/** The task that takes a copy from its making to its report (see the file's head). */
function retroTask({ session, harness, settings, held }: Sources) {
	/** The session's agent thing as its agents hold it, once they do. */
	const agentThing = async (open: OpenHarness, context: Parameters<OpenHarness["ready"]>[0]) => {
		await open.ready(context);
		await until(held, () => open.objects !== undefined, context);
		return open.objects!.agent;
	};

	return defineTask<RetroInput, RetroState, null>({
		name: autoretroPlugin.id("retro"),
		version: 1,
		initial: () => ({ phase: "register" }),
		phases: {
			register: async (task, runtime, context) => {
				const { copy, name, at } = task.input;
				const key = conversationKey(copy);
				const save = (failed: string) =>
					runtime.commit(() => ({ status: "running", checkpoint: { phase: "save", came: { failed } } }), context);
				const open = harness.value!;
				const known = (await until(settings, (now) => now?.known === true, context)) as KnownSettings;
				// Registered before a restart cut this phase off: not again.
				if (known.conversations.get(key)?.name === undefined) {
					const agent = withTicks(await agentThing(open, context), "spawn");
					if (agent === undefined) return save("This session's agents may start no subagents.");
					try {
						await chord((ctx) => agent.addAgent({ conversation: key, name, forkedAt: at }, ctx), context);
					} catch (error) {
						if (!refusal(error)) throw error;
						return save(`The copy was refused: ${error.message}`);
					}
				}
				// Its model and tools apply before its first request.
				const applied = (await until(
					settings,
					(now) => now?.known === true && now.conversations.get(key)?.name !== undefined,
					context,
				)) as KnownSettings;
				await open.ready(context);
				// Never on another model than the session's.
				const model = applied.conversations.get(key)?.model;
				if (model && runtime.models.getModel(model.provider, model.model) === undefined)
					return save(`The session's model ${model.model} isn't available.`);
				return runtime.commit(() => ({ status: "running", checkpoint: { phase: "ask" } }), context);
			},
			ask: async (task, runtime, context) => {
				const copy = (await runtime.conversation(task.input.copy, context))!;
				const author = { kind: "plugin", plugin: autoretroPlugin.name, name: "Autoretro" } as const;
				return runtime.commit(async (tx) => {
					await copy.admit(tx, {
						...inputDraft(author, task.input.text, []),
						requestId: `autoretro:${task.input.request}`,
						notify: { taskId: runtime.taskId, key: SETTLED },
					});
					return {
						status: "sleeping",
						signals: [SubmissionSettled.key(SETTLED)],
						checkpoint: { phase: "written" },
					};
				}, context);
			},
			written: async (_task, runtime, context) => {
				const settled = await runtime.readSignal(SubmissionSettled, SETTLED, context);
				if (settled?.kind !== "value") throw new Error("autoretro: woke before the copy's run ended");
				return runtime.commit(
					async (tx) => ({
						status: "running",
						checkpoint: { phase: "save", came: await cameTo(tx, settled.value) },
					}),
					context,
				);
			},
			save: async (task, runtime, context) => {
				const { request, copy } = task.input;
				const { came } = task.state.checkpoint;
				const folder = (await harness.value!.location(conversationKey(copy), context))?.folder ?? "";
				try {
					await chord(async (ctx) => {
						const desk = await ctx.get(Desk, { session });
						if ("failed" in came) return desk.failReport({ request, why: came.failed }, ctx);
						const report = came.report.slice(0, REPORT_MAX);
						return desk.saveReport({ request, report, candidates: headings(report).length, folder }, ctx);
					}, context);
				} catch (error) {
					// Taken back by its person, or saved right before a restart: nobody waits for it any more.
					if (!isChordError(error, "invalid")) throw error;
				}
				return runtime.commit(() => ({ status: "running", checkpoint: { phase: "away" } }), context);
			},
			away: async (task, runtime, context) => {
				const agent = withTicks(await agentThing(harness.value!, context), "archive");
				const conversation = conversationKey(task.input.copy);
				try {
					if (agent !== undefined)
						await chord((ctx) => agent.archiveAgent({ conversation, archived: true }, ctx), context);
				} catch (error) {
					// It stays listed, or was never registered: the report is what counts.
					if (!refusal(error)) throw error;
					reportError("autoretro: a copy stays listed", error, context);
				}
				return runtime.commit(
					() => ({ status: "terminal", outcome: { status: "completed", result: null } }),
					context,
				);
			},
		},
		abort: (_task, runtime, context) =>
			runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
	});
}

export function serveCopies(host: FacetHost<PiRoamPrincipal>): void {
	// Registries are read from an object's `self`.
	contribute(host, autoretroPlugin.id("copy-tasks"), (part) => {
		const { session } = part.registry(WorkerRuntime).value;
		const Retro = retroTask({
			session,
			harness: part.registry(SessionHarness),
			settings: part.registry(SessionSettings),
			held: part.registry(HeldThings),
		});
		part.contribute(HarnessPlugins, [
			defineExtension({ name: autoretroPlugin.id("copies"), tasks: [Anchor, Retro] }),
		]);
	});
	host.serve(
		Copies,
		({ session }, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			const settings = self.registry(SessionSettings);
			const Retro = retroTask({ session, harness, settings, held: self.registry(HeldThings) });
			return {
				start: async ({ request }, ctx) => {
					const open = (await until(harness, (now) => now !== undefined, ctx))!;
					const known = await until(settings, (now) => now !== undefined, ctx);
					if (open.closing || known?.known !== true || known.ended)
						throw invalid("args", "autoretro: this session's work ended");
					const task = await (await ctx.get(Desk, { session })).task({ request }, ctx);
					if (task.kind !== "retro") throw invalid("args", "autoretro: nobody waits for this retrospective");
					const main = conversationId(known.main);
					const name = `retro ${request.slice(-6)}`;
					await open.durable.commit(async (tx) => {
						const at = await forkPoint(tx, main);
						if (at === undefined)
							throw invalid("args", "autoretro: nothing is finished in this session yet", {
								message: messages.message("nothingYet"),
							});
						const anchor = await tx.createTask(Anchor, null, {
							ownership: { kind: "conversation" },
							conversationId: main,
							background: true,
						});
						const ownership = { ownership: { kind: "task", taskId: anchor } } as const;
						const copy = await tx.forkConversation(main, at, ownership);
						await tx.createTask(Retro, { request, copy: copy.id, name, at, text: copyBrief(task) }, ownership);
					}, ctx);
					open.durable.resume();
					return null;
				},
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "server" ? allow({}) : deny("autoretro: the server alone starts a copy")),
		},
	);
}

/** Whether the server refused a call, as opposed to not having answered it. */
const refusal = (error: unknown): error is Error => isChordError(error, "invalid") || isChordError(error, "forbidden");

/**
 * Where a copy of conversation `main` ends: at its newest entry, or, while it works, before the run under way, whose
 * tool calls may still lack their results; `undefined`: nothing is there yet.
 */
async function forkPoint(tx: Tx, main: ConversationId): Promise<EntryId | undefined> {
	const { run } = await tx.doc(LiveDoc, main);
	if (run === undefined) return tx.latestEntryId(main);
	if (run.first === undefined) return undefined;
	return (await tx.scanEntries({ conversationId: main, maxEntryId: (run.first - 1) as EntryId }, 1)).items[0]?.id;
}

/** What the run of the copy's one input came to, read in `tx`. */
async function cameTo(tx: Tx, settled: SettledSubmissionRecord): Promise<Came> {
	if (settled.type !== "input") throw new Error(`autoretro: a ${settled.type} settled where an input was sent`);
	if (settled.status !== "done") {
		if (settled.reason === "aborted") return { failed: "It was stopped." };
		const detail =
			settled.detail === undefined
				? ""
				: `: ${typeof settled.detail === "string" ? settled.detail : JSON.stringify(settled.detail)}`;
		return { failed: `The model gave no report (${settled.reason}${detail}).` };
	}
	const message = (await tx.entry(AssistantEntry, settled.answer))?.model?.[0];
	const report =
		message?.role === "assistant"
			? message.content
					.flatMap((part) => (part.type === "text" ? [part.text] : []))
					.join("")
					.trim()
			: "";
	return report === "" ? { failed: "The model answered without a report." } : { report };
}
