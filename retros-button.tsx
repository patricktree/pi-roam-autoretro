// Retros in the sidebar's head: opens the inbox, and says how much waits there.

import { Button } from "@earendil-works/elanor-react";
import { PI_WORKSPACE } from "@earendil-works/pi-roam/v1";
import {
	AutoAwesomeIcon,
	useHeld,
	useLinks,
	useMessages,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { InboxKind, Retros } from "./contract.ts";
import styles from "./inbox.module.css";
import { messages } from "./messages.ts";

const NO_PARAMS = {} as const;
const WAITING = ["waiting"] as const;
const INFO = ["info"] as const;
const INBOX = { kind: InboxKind } as const;

export function RetrosButton() {
	const { t } = useMessages(messages);
	const links = useLinks();
	const retros = useHeld(Retros, NO_PARAMS, WAITING);
	// The inbox is a thing in Global: a guest of one project can't open it.
	const global = useWorkspace(PI_WORKSPACE, INFO);
	const pi = global.kind === "ready" ? global.held.data.info.workspace : undefined;
	const things = useThings(PI_WORKSPACE, INBOX);
	const inbox = things.kind === "ready" ? things.rows[0]?.thing : undefined;
	if (retros.kind !== "ready" || pi === undefined || inbox === undefined) return null;
	const { waiting } = retros.held.data;
	return (
		<Button
			data-autoretro-open=""
			hierarchy="tertiary"
			iconStart={<AutoAwesomeIcon />}
			onClick={() => links.open({ kind: "thing", workspace: pi, thing: inbox })}
		>
			<span className={styles.buttonName}>
				{t("title")}
				{waiting === 0 ? null : (
					<span aria-label={t("waiting", waiting)} className={styles.count} role="img">
						{waiting}
					</span>
				)}
			</span>
		</Button>
	);
}
