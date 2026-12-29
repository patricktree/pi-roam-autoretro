// The inbox: open findings to decide on, reports that wait for a digest, and, folded, what is hidden or done.

import { Markdown } from "@earendil-works/elanor-markdown/react";
import { Button, Text } from "@earendil-works/elanor-react";
import { lastName, PI_WORKSPACE, type SessionId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	AutoAwesomeIcon,
	ErrorLine,
	ExpandLessIcon,
	ExpandMoreIcon,
	type Held,
	NotAvailable,
	SheetFrame,
	type ThingViewProps,
	useAction,
	useHeld,
	useLinks,
	useMessages,
	useSheet,
	useWatch,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { firstOffered, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { TimeAgo, useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import { TitledPage } from "@earendil-works/pi-roam/v1/web/things";
import { type ReactNode, useEffect, useEffectEvent, useState } from "react";
import {
	type FindingId,
	type FindingRow,
	type FindingStatus,
	type InboxKind,
	type ReportId,
	type ReportRow,
	type ReportState,
	Retros,
} from "./contract.ts";
import styles from "./inbox.module.css";
import { ranked, sessionsOf } from "./merge.ts";
import { messages } from "./messages.ts";
import { type Scope, scopesOf } from "./scopes.ts";

const NO_PARAMS = {} as const;
const READ = ["digesting", "unplaced", "reports", "findings"] as const;
const INFO = ["info"] as const;
type Mine = Held<typeof Retros, typeof READ>;

/** How long a retrospective may run before the inbox says that something is off. */
const LATE_MS = 30 * 60_000;

export function Inbox({ workspace }: ThingViewProps<typeof InboxKind>) {
	const { t } = useMessages(messages);
	const hold = useHeld(Retros, NO_PARAMS, READ);
	return (
		<TitledPage Icon={AutoAwesomeIcon} subtitle={t("subtitle")} title={t("title")}>
			{hold.kind === "loading" ? (
				<Text className={styles.quiet}>{t("loading")}</Text>
			) : hold.kind === "unavailable" ? (
				<NotAvailable />
			) : hold.kind === "failed" ? (
				<ErrorLine text={hold.error} />
			) : (
				<Contents held={hold.held} workspace={workspace} />
			)}
		</TitledPage>
	);
}

/** What the sheet shows: a finding or a report, by id, so it follows the row and closes when that goes. */
type Opened =
	| { readonly kind: "finding"; readonly finding: FindingId }
	| { readonly kind: "report"; readonly report: ReportId };

function Contents({ held, workspace }: { readonly held: Mine; readonly workspace: WorkspaceId }) {
	const { t } = useMessages(messages);
	const [opened, setOpened] = useState<Opened>();
	const sheet = useSheet();
	const show = (what: Opened) => {
		setOpened(what);
		sheet.open("row", { ended: () => setOpened(undefined) });
	};
	const placing = useAction(held);
	const { digesting, unplaced } = held.data;
	const place = useEffectEvent(() => void placing.run((ctx) => held.plain.place(ctx)));
	useEffect(() => {
		if (unplaced) place();
	}, [unplaced]);
	const reports = held.data.reports.rows;
	const findings = held.data.findings.rows;
	if (reports.length === 0 && findings.length === 0) return <Text className={styles.quiet}>{t("empty")}</Text>;
	const findingRows = (rows: readonly FindingRow[]) =>
		rows.map((row) => (
			<FindingLine
				held={held}
				key={row.finding}
				onOpen={() => show({ kind: "finding", finding: row.finding })}
				row={row}
				sessions={sessionsOf(row, reports)}
			/>
		));
	const reportRows = (rows: readonly ReportRow[]) =>
		rows.map((row) => (
			<ReportLine key={row.report} onOpen={() => show({ kind: "report", report: row.report })} row={row} />
		));
	const finding = opened?.kind === "finding" ? findings.find((row) => row.finding === opened.finding) : undefined;
	const report = opened?.kind === "report" ? reports.find((row) => row.report === opened.report) : undefined;
	return (
		<div className={styles.inbox} data-autoretro-inbox="">
			<ErrorLine text={placing.error} />
			{scopesOf(reports, findings).map((scope) => (
				<ScopeSection
					digesting={digesting.find((each) => !scope.everywhere && each.project === scope.project)?.session}
					findingRows={findingRows}
					global={workspace}
					held={held}
					key={scope.everywhere ? "everywhere" : `project:${scope.project}`}
					reportRows={reportRows}
					reports={reports}
					scope={scope}
				/>
			))}
			{!sheet.isOpen("row") ? null : finding !== undefined ? (
				<FindingSheet held={held} key={finding.finding} onClose={sheet.close} reports={reports} row={finding} />
			) : report !== undefined ? (
				<ReportSheet held={held} key={report.report} onClose={sheet.close} row={report} />
			) : (
				// Removed on another device while it was open.
				<SheetFrame onClose={sheet.close} title={t("title")}>
					<Text className={styles.quiet}>{t("gone")}</Text>
				</SheetFrame>
			)}
		</div>
	);
}

type ScopeProps = {
	readonly scope: Scope;
	readonly held: Mine;
	readonly global: WorkspaceId;
	readonly digesting: SessionId | undefined;
	/** Every report, which says in how many sessions a finding was seen. */
	readonly reports: readonly ReportRow[];
	readonly findingRows: (rows: readonly FindingRow[]) => ReactNode;
	readonly reportRows: (rows: readonly ReportRow[]) => ReactNode;
};

/** What the inbox holds of one project, or for all of them. */
function ScopeSection(props: ScopeProps) {
	const { t } = useMessages(messages);
	const { scope } = props;
	if (scope.everywhere) return <ScopeContents {...props} title={t("everywhere")} workspace={undefined} />;
	if (scope.project === PI_WORKSPACE)
		return <ScopeContents {...props} title={t("noProject")} workspace={props.global} />;
	return <ProjectSection {...props} />;
}

/** A project's part, under its name as it is now while the person can read it. */
function ProjectSection(props: ScopeProps) {
	const { scope, global } = props;
	const hold = useWorkspace(scope.project, INFO);
	const present = hold.kind === "ready" ? hold.held.can.present : undefined;
	const makes = useWatch(present?.makes);
	// Known only once the place is: a digest would offer Global's models meanwhile.
	const loading = hold.kind === "loading" || (present !== undefined && makes === undefined);
	const workspace = loading ? undefined : makes?.includes(SessionWorkspace.name) ? scope.project : global;
	const title = hold.kind === "ready" ? hold.held.data.info.name : scope.name;
	return <ScopeContents {...props} title={title} workspace={workspace} />;
}

/** `workspace`: where a digest would run; none while that isn't known, and for all projects, which have no reports. */
function ScopeContents({
	scope,
	held,
	digesting,
	reports: all,
	findingRows,
	reportRows,
	title,
	workspace,
}: ScopeProps & { readonly title: string; readonly workspace: WorkspaceId | undefined }) {
	const { t } = useMessages(messages);
	const { reports, findings } = scope;
	const having = (status: FindingStatus) =>
		ranked(
			findings.filter((row) => row.status === status),
			all,
		);
	const inState = (state: ReportState) => reports.filter((row) => row.state === state);
	const open = having("open");
	const ready = inState("ready");
	const running = inState("running");
	const failed = inState("failed");
	const quiet = open.length + ready.length + running.length + failed.length === 0 && digesting === undefined;
	return (
		<section className={styles.scope} data-autoretro-scope={scope.everywhere ? "everywhere" : scope.project}>
			<h2 className={styles.scopeHeading}>{title}</h2>
			{quiet ? <Text className={styles.quiet}>{t("nothingWaits")}</Text> : null}
			{open.length === 0 ? null : (
				<Group count={open.length} title={t("findings")}>
					{findingRows(open)}
				</Group>
			)}
			{ready.length === 0 && digesting === undefined ? null : (
				<Group count={ready.length} title={t("toDigest")}>
					{digesting !== undefined ? (
						<RunningDigest held={held} project={scope.project} session={digesting} />
					) : workspace === undefined ? null : (
						<StartDigest held={held} project={scope.project} workspace={workspace} />
					)}
					{reportRows(ready)}
				</Group>
			)}
			{running.length === 0 ? null : (
				<Group count={running.length} title={t("running")}>
					{reportRows(running)}
				</Group>
			)}
			{failed.length === 0 ? null : (
				<Group count={failed.length} title={t("failed")}>
					{reportRows(failed)}
				</Group>
			)}
			<Fold rows={having("watching")} title={t("watching")}>
				{findingRows}
			</Fold>
			<Fold rows={having("dismissed")} title={t("dismissed")}>
				{findingRows}
			</Fold>
			<Fold rows={inState("digested")} title={t("digested")}>
				{reportRows}
			</Fold>
		</section>
	);
}

function Group({
	title,
	count,
	children,
}: {
	readonly title: string;
	readonly count: number;
	readonly children: ReactNode;
}) {
	return (
		<section className={styles.group}>
			<h3 className={styles.heading}>
				{title}
				{count === 0 ? null : <span className={styles.count}>{count}</span>}
			</h3>
			{children}
		</section>
	);
}

/** A group that starts folded; none while it is empty. */
function Fold<Row>({
	title,
	rows,
	children,
}: {
	readonly title: string;
	readonly rows: readonly Row[];
	readonly children: (rows: readonly Row[]) => ReactNode;
}) {
	const [open, setOpen] = useState(false);
	if (rows.length === 0) return null;
	return (
		<section className={styles.group}>
			<Button
				aria-expanded={open}
				className={styles.fold}
				hierarchy="tertiary"
				iconEnd={open ? <ExpandLessIcon /> : <ExpandMoreIcon />}
				onClick={() => setOpen(!open)}
			>
				{`${title} · ${rows.length}`}
			</Button>
			{open ? children(rows) : null}
		</section>
	);
}

/** A project's digest running now. */
function RunningDigest({
	held,
	project,
	session,
}: {
	readonly held: Mine;
	readonly project: WorkspaceId;
	readonly session: SessionId;
}) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const links = useLinks();
	return (
		<div className={styles.bar} data-autoretro-digesting="">
			<Text>{t("digesting")}</Text>
			<Button
				density="compact"
				hierarchy="secondary"
				onClick={() => links.open({ kind: "workspace", workspace: session })}
			>
				{t("openSession")}
			</Button>
			<Button
				density="compact"
				hierarchy="tertiary"
				onClick={() => void action.run((ctx) => held.plain.discardDigest({ project }, ctx))}
				pending={action.pending}
			>
				{t("stopDigest")}
			</Button>
			<ErrorLine text={action.error} />
		</div>
	);
}

/** The button that digests `project`'s reports, in a session in `workspace`. */
function StartDigest({
	held,
	project,
	workspace,
}: {
	readonly held: Mine;
	readonly project: WorkspaceId;
	readonly workspace: WorkspaceId;
}) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	// As the start screen chooses a new session's model: Session defaults', else the first one offered.
	const models = useSessionModels(workspace, "new");
	const nearest = useNearestDefaults(workspace);
	const known = models.kind === "ready" && nearest.kind === "ready";
	const model = known ? (nearest.defaults?.model ?? firstOffered(models.rows)) : null;
	return (
		<div className={styles.bar}>
			<Button
				data-autoretro-digest=""
				disabled={model === null}
				hierarchy="secondary"
				onClick={() => {
					if (model !== null) void action.run((ctx) => held.plain.digest({ project, model }, ctx));
				}}
				pending={action.pending}
			>
				{t("digest")}
			</Button>
			<Text className={styles.quiet}>{known && model === null ? t("noModel") : t("digestHint")}</Text>
			<ErrorLine text={action.error} />
		</div>
	);
}

function FindingLine({
	row,
	held,
	sessions,
	onOpen,
}: {
	readonly row: FindingRow;
	readonly held: Mine;
	readonly sessions: number;
	readonly onOpen: () => void;
}) {
	const { t } = useMessages(messages);
	const facts = [t(row.severity), row.area, t("seen", sessions), row.where];
	if (row.cameBack) facts.unshift(t("cameBack"));
	return (
		<div className={styles.row} data-autoretro-finding={row.finding} data-severity={row.severity}>
			<button className={styles.open} onClick={onOpen} type="button">
				<span className={styles.name}>{row.title}</span>
				<span className={styles.facts}>{facts.join(" · ")}</span>
			</button>
			<Decide held={held} row={row} />
		</div>
	);
}

/** What the person may decide on a finding: hide it for now or for good, or show it again. */
function Decide({ row, held }: { readonly row: FindingRow; readonly held: Mine }) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const to = (status: FindingStatus) => () =>
		void action.run((ctx) => held.plain.decide({ finding: row.finding, status }, ctx));
	return (
		<div className={styles.acts}>
			{row.status === "open" ? (
				<>
					<Button
						density="compact"
						hierarchy="secondary"
						onClick={to("watching")}
						pending={action.pending}
						title={t("watchHint")}
					>
						{t("watch")}
					</Button>
					<Button
						data-autoretro-dismiss=""
						density="compact"
						hierarchy="tertiary"
						onClick={to("dismissed")}
						pending={action.pending}
						title={t("dismissHint")}
					>
						{t("dismiss")}
					</Button>
				</>
			) : (
				<Button density="compact" hierarchy="secondary" onClick={to("open")} pending={action.pending}>
					{t("reopen")}
				</Button>
			)}
			<ErrorLine text={action.error} />
		</div>
	);
}

function ReportLine({ row, onOpen }: { readonly row: ReportRow; readonly onOpen: () => void }) {
	const { t } = useMessages(messages);
	const running = row.state === "running";
	// A session without a folder of its own works in a scratch folder named by its id: that says nothing.
	const name = row.folder === "" ? "" : lastName(row.folder);
	const folder = name === row.session ? "" : name;
	const late = running && Date.now() - row.startedAt > LATE_MS;
	return (
		<div className={styles.row} data-autoretro-report={row.report}>
			<button className={styles.open} onClick={onOpen} type="button">
				<span className={styles.name}>{row.sessionName}</span>
				<span className={styles.facts}>
					{running
						? t(late ? "lateReport" : "runningReport")
						: row.state === "failed"
							? t("failedReport")
							: t("candidates", row.candidates)}
					{" · "}
					<TimeAgo at={running ? row.startedAt : row.endedAt} />
					{folder === "" ? null : ` · ${folder}`}
				</span>
			</button>
		</div>
	);
}

function FindingSheet({
	row,
	held,
	reports,
	onClose,
}: {
	readonly row: FindingRow;
	readonly held: Mine;
	readonly reports: readonly ReportRow[];
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const from = row.reports.map(
		(id) => reports.find((report) => report.report === id)?.sessionName ?? t("removedReport"),
	);
	return (
		<SheetFrame onClose={onClose} title={row.title}>
			<div className={styles.sheet} data-autoretro-sheet="">
				<Text className={styles.quiet}>{[t(row.severity), row.area, row.where].join(" · ")}</Text>
				<div className={styles.text}>
					<Markdown text={row.proposal} />
				</div>
				<Text className={styles.quiet}>{`${t("evidence")}: ${[...new Set(from)].join(", ")}`}</Text>
				<Decide held={held} row={row} />
			</div>
		</SheetFrame>
	);
}

function ReportSheet({
	row,
	held,
	onClose,
}: {
	readonly row: ReportRow;
	readonly held: Mine;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const reading = useAction(held);
	const removing = useAction(held);
	const [text, setText] = useState<string>();
	const running = row.state === "running";
	const load = useEffectEvent(async () => {
		const read = await reading.overlap((ctx) => held.plain.read({ report: row.report }, ctx));
		if (read.kind === "done") setText(read.value.text);
	});
	// Read when it opens, and again once a running one is saved.
	useEffect(() => {
		if (!running) void load();
	}, [running]);
	return (
		<SheetFrame onClose={onClose} title={row.sessionName}>
			<div className={styles.sheet} data-autoretro-sheet="">
				<Text className={styles.quiet}>
					{running
						? t("runningReport")
						: row.state === "failed"
							? t("failedReport")
							: t("candidates", row.candidates)}
				</Text>
				{text === undefined ? null : (
					<div className={styles.text}>
						<Markdown text={text} />
					</div>
				)}
				<ErrorLine text={reading.error ?? removing.error} />
				<div className={styles.acts}>
					{running ? (
						<Button
							density="compact"
							hierarchy="secondary"
							onClick={() => links.open({ kind: "workspace", workspace: row.session })}
						>
							{t("openSession")}
						</Button>
					) : null}
					<Button
						density="compact"
						hierarchy="tertiary"
						onClick={async () => {
							const removed = await removing.run((ctx) => held.plain.remove({ report: row.report }, ctx));
							if (removed.kind === "done") onClose();
						}}
						pending={removing.pending}
						semantic="negative"
					>
						{t("remove")}
					</Button>
				</div>
			</div>
		</SheetFrame>
	);
}
