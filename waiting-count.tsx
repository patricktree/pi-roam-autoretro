// The end of the inbox's row in the sidebar: how many reports and findings wait there; nothing while none do.

import { useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { Retros } from "./contract.ts";
import styles from "./inbox.module.css";
import { messages } from "./messages.ts";

const NO_PARAMS = {} as const;
const WAITING = ["waiting"] as const;

export function WaitingCount() {
	const { t } = useMessages(messages);
	const hold = useHeld(Retros, NO_PARAMS, WAITING);
	if (hold.kind !== "ready" || hold.held.data.waiting === 0) return null;
	const { waiting } = hold.held.data;
	return (
		<span aria-label={t("waiting", waiting)} className={styles.count} data-autoretro-waiting="" role="img">
			{waiting}
		</span>
	);
}
