# Changelog

## [0.5.0]

### Added

- The inbox is grouped by project. What holds for all of them stands first, under All projects; sessions outside a project are under No project.
- A finding that a digest sees in a second project moves to All projects instead of being listed twice.

### Changed

- Each project has its own Digest, which takes that project's reports alone and runs in that project.
- Reports and findings from before get their project from their sessions the first time you open the inbox. Those whose session is gone go under No project. This changes the stored data: older versions can't read it.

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
