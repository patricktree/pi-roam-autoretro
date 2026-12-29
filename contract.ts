// The plugin's contract: a person's retros (`Retros`: their reports, the findings digested from them, and what they do
// with both) and the switches of the agents' tools. Data only: every facet imports it.

import {
	arr,
	type Brand,
	bool,
	EpochMs,
	int,
	listOf,
	method,
	obj,
	oneOf,
	opt,
	Server,
	SessionId,
	type Static,
	str,
	viewer,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ModelChoice, toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { messages } from "./messages.ts";
import { autoretroPlugin } from "./plugin.ts";

// The plugin's message catalog, for translations.
export { messages } from "./messages.ts";

/** A report's id. */
export type ReportId = Brand<string, "patricktree.autoretro.report">;
/** A report's id (see `ReportId`). */
export const ReportId = str<ReportId>();

/** A finding's id. */
export type FindingId = Brand<string, "patricktree.autoretro.finding">;
/** A finding's id (see `FindingId`). */
export const FindingId = str<FindingId>();

/** The longest report, in UTF-16 units. */
export const REPORT_MAX = 60_000;

/**
 * Where a report stands: its session's agent still writes it (`running`), it failed (its text says why), it waits for a digest (`ready`), or it needs
 * none any more (`digested`: a digest took it, or it found nothing to improve).
 */
export const ReportState = oneOf("running", "failed", "ready", "digested");
/** Where a report stands (see `ReportState`). */
export type ReportState = Static<typeof ReportState>;

/**
 * The project something belongs to: the workspace its session is right below, `""` (Global) for none, and its name as it
 * was then, for when it can't be read any more.
 */
const IN_PROJECT = { project: WorkspaceId, projectName: str() };

/** A report in the inbox, without its text; `endedAt` is 0 while it runs, `folder` "" where the session had none. */
export const ReportRow = obj({
	report: ReportId,
	session: SessionId,
	sessionName: str(),
	...IN_PROJECT,
	folder: str(),
	state: ReportState,
	candidates: int({ min: 0 }),
	startedAt: EpochMs,
	endedAt: EpochMs,
});
/** A report in the inbox (see `ReportRow`). */
export type ReportRow = Static<typeof ReportRow>;

/** How much a finding costs while it stays. */
export const Severity = oneOf("high", "medium", "low");
/** How much a finding costs while it stays (see `Severity`). */
export type Severity = Static<typeof Severity>;

/**
 * Where a finding stands: shown to the person (`open`), hidden until another report has it (`watching`), or hidden for
 * good (`dismissed`).
 */
export const FindingStatus = oneOf("open", "watching", "dismissed");
/** Where a finding stands (see `FindingStatus`). */
export type FindingStatus = Static<typeof FindingStatus>;

/** The retro skill's categories. */
export const Area = oneOf(
	"navigation",
	"automated checks",
	"coding standards",
	"global AGENTS.md",
	"tool economy",
	"no-ops",
	"information access",
	"other",
);
/** One of the retro skill's categories (see `Area`). */
export type Area = Static<typeof Area>;

/** What a digest says of a finding: a title, its area and severity, where the change belongs, and the change itself. */
export const FINDING = {
	title: str({ min: 1, max: 200 }),
	area: Area,
	severity: Severity,
	where: str({ min: 1, max: 300 }),
	proposal: str({ min: 1, max: 8_000 }),
};

/**
 * A finding: what it says, its project or that it holds for all of them (`everywhere`; then its project is none), where
 * it stands, whether it came back after it was hidden, and the reports that have it.
 */
export const FindingRow = obj({
	finding: FindingId,
	...FINDING,
	...IN_PROJECT,
	everywhere: bool(),
	status: FindingStatus,
	cameBack: bool(),
	reports: arr(ReportId),
	updatedAt: EpochMs,
});
/** A finding (see `FindingRow`). */
export type FindingRow = Static<typeof FindingRow>;

/** The most reports one digest takes, the oldest first; the rest wait for the next. */
export const DIGEST_MAX = 40;

/** The calling person's own retros. Who that is comes from their sign-in, never from a parameter. */
export const Retros = autoretroPlugin.remote("retros", {
	version: 4, // projects
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		/** How many reports wait for a digest and findings for a decision. */
		waiting: int({ min: 0 }),
		/** The digests running now, one a project at most, by their sessions. */
		digesting: arr(obj({ project: WorkspaceId, session: SessionId })),
		/** Whether something from before there were projects hasn't got its own yet (`place`). */
		unplaced: bool(),
		/** Every report, the newest first. */
		reports: listOf(ReportRow),
		/** Every finding, the latest changed first. */
		findings: listOf(FindingRow),
	},
	methods: {
		/**
		 * Asks session `session`'s agent for a retrospective. With `archive` it writes it itself and archives the session
		 * once it is saved; without, a copy of the conversation writes it, and the session and its agent take no part.
		 */
		start: method(obj({ session: SessionId, archive: bool() })),
		/**
		 * Starts a digest of `project`'s reports that wait, in a Private session of its own on `model`: in that project, or
		 * in Global where the person may make none there.
		 */
		digest: method(obj({ project: WorkspaceId, model: opt(ModelChoice) }), obj({ session: SessionId })),
		/** Gives up `project`'s digest running now: its reports wait again, and it can save nothing. */
		discardDigest: method(obj({ project: WorkspaceId })),
		/** Finds the project of what was saved before there were projects. */
		place: method(),
		/** A report's Markdown. */
		read: method(obj({ report: ReportId }), obj({ text: str() })),
		remove: method(obj({ report: ReportId })),
		decide: method(obj({ finding: FindingId, status: FindingStatus })),
	},
});

/** The agents' tools by their switches, each the last part of its tool's name. */
export const AUTORETRO_TOOLS = ["brief", "report", "findings", "save_report", "save_digest"] as const;

/** Whether agents get the tools: one seeded in Pi, a place overrides it. */
export const AutoretroToolsKind = autoretroPlugin.thing("tools", toolSwitches(AUTORETRO_TOOLS, "Autoretro"));

/**
 * Where the inbox opens: one thing in Global, made with the plugin, so Coding shows it beside its sidebar. It holds
 * nothing: what its view shows is the reader's own (`Retros`).
 */
export const InboxKind = autoretroPlugin.thing("inbox", {
	version: 1,
	state: {},
	methods: {},
	ticks: { read: { label: messages.message("tickRead"), for: "people", gives: [], atLeast: viewer } },
	seed: { name: "Retros", input: {} },
});

/** The inbox's view. */
export const InboxView = autoretroPlugin.view("inbox");
