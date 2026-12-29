# Changelog

## [0.4.0]

### Changed

- Retrospect leaves nothing in the session's conversation and doesn't keep its agent busy: the plugin makes the copy itself, so you can go on right away. It also works where agents may start no subagents.
- A retrospective that ends without a report says why in the inbox, under Without a report.
- One Retrospect of yours runs per session at a time.

## [0.3.0]

### Added

- Retrospect in a session's menu: a copy of the conversation writes the report, and the session goes on without the skills or the report in its context.
- A later retrospective of a session sees the earlier ones and reports only what is new.

### Changed

- Findings say in how many sessions they were seen, not in how many retros: a session looked at twice counts once.
- A report's candidates are counted from its headings.

## [0.2.1]

### Fixed

- Retros showed twice in the sidebar. One entry is left, and it carries the count.

## [0.2.0]

### Added

- Archive & Retrospect in a session's menu: its agent runs Matt Pocock's unmodified `retro` skill, saves the report, then archives the session.
- Retros in the sidebar: a personal inbox of reports and findings.
- Digest: a Private session merges the waiting reports into ranked findings and matches them against known ones.
- Keep watching and Dismiss, which later digests respect.
