---
name: studio-code-review
description: Review PopAct code changes, related repository merge requests, or local diffs for code-level defects and maintainability. Explain the impact in plain language and give numbered findings with code evidence. Apply specific findings when the developer requests a repair by ID.
---

# Studio code review

Use [PopAct coding conventions](../studio-code-style/SKILL.md) and its layer references as the source for PopAct rules. Read the target repository's instructions, configuration, and nearby examples. For a related repository, use its own conventions and available shared components, tokens, and commands. Use transferable PopAct guidance as review criteria and cite target-repository evidence for each finding.

## Review by default

Keep the reviewed sources and staging unchanged. Identify the repository and scope. Include staged, unstaged, and relevant untracked files for a working-copy review. For an MR, compare its head with the merge base of the target and head. Inspect cross-repository MRs in their own checkout.

Follow the changed code into affected callers, shared implementations, styles, and tests. Attribute each finding to the reviewed change. Check responsibility and reuse, naming and units, boundary validation, null and zero values, async ordering and cleanup, and unrelated churn. For generated files tracked alongside source, rebuild in an isolated checkout with the target's documented command and compare the relevant output with the reviewed revision.

Read [Renderer review](references/renderer-review.md) for UI, styles, copy, or interaction changes. Check all added or changed UI implementations for missed reuse of shared or feature components. Use the reference to establish evidence for reuse findings, state regressions, and justified exceptions. For other layers, use the relevant sections of the [PopAct layer conventions](../studio-code-style/references/layers.md) or the target repository's equivalents.

Use the target repository's relevant command-line checks. Isolate checks that rewrite tracked files. Keep browser-based regression outside this workflow. Record failures, omitted checks and their reasons, and the actual scope of passing checks.

Read [Report format](references/report-format.md) when writing findings and impact. Default to a mixed product and engineering audience. Lead with what happens, who is affected, and what needs attention. Use the three-part finding format and link the exact evidence and edit locations from the relevant bullets. Show the file path and line number in each code link. Give every recommendation a verification step the code submitter can perform independently.

## Apply selected changes

Edit only when the developer asks to apply findings. Read [Apply fixes](references/apply-fixes.md) to resolve the requested IDs against the current checkout, preserve unrelated work, and verify and report each selected result. Follow repository instructions for any requested commit or publication.
