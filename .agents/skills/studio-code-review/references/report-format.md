# Review report format

Write in the user's language. Open with one or two sentences on the most important outcome, the affected flow or audience, and what needs attention before merge when the evidence supports that judgment. A reader should be able to understand the summary and finding titles without knowing the code or the priority scale. Follow with the scope in one short line. State the repository, target, reviewed head and merge base for an MR, or what the local diff covers.

Present findings in P0, P1, then P2 order. When findings exist, put the total and nonzero counts in the findings heading, for example `修改建议（共 5 条，P1 1 条，P2 4 条）`. If there are no findings, say so within the reviewed scope and report the checks that support the result.

## Numbered findings

Use this layout for each independent repair. Start the heading with a plain number, a separate inline code priority label, and the issue type in the user's language. Write the title around the observed behavior or the risk a reader can act on. Keep the title and three bullets readable without opening links. The numbers identify items within this report and are referenced by the apply workflow.

```markdown
### 1 ｜ `P1` <类型> · <产品场景和具体问题>

- **问题**  <触发条件、具体影响和技术证据> <问题位置链接>
- **修改**  <需要恢复的行为或补上的检查> <修改位置链接>
- **验证**  <代码提交者可自行执行的命令或步骤、必要条件和通过标准>
```

- **Problem.** Lead with the trigger and effect in terms the reader recognizes, such as “Pro 版下载按钮”. Distinguish a confirmed effect from a possible one. For a test gap, say which failure can go undetected. For a maintenance or convention issue, state the concrete cost when supported by the evidence. Follow with the code mechanism and the exact link to the problem. Cite any applicable contract or convention.
- **Change.** Lead with the outcome the repair should achieve. Give the minimal change and link its exact edit location, including when it shares the problem's location. When recommending reuse, link the existing component and name the variant or composition that fits. For new or missing code, link the existing caller or insertion point and give the proposed file path when applicable.
- **Verification.** Make every check executable by the code submitter independently of QA. Give the relevant command or precise local steps, any input or setup needed, and the expected result. Prefer existing targeted tests, scans, or supported local checks. If an existing check misses the failure, describe the regression scenario and the assertion to add. For dependencies outside the submitter's control, use a local fixture or stub when it can establish the same claim. When verification is blocked, record the missing prerequisite and the next step the submitter can take. Put actual results and coverage limits in the shared coverage note.

Put code links at the end of the corresponding bullet. Use the repository-relative `path:line` as the visible Markdown link text. For a local review, link to the absolute file path with `:line` inside the link target. Wrap a target containing spaces in angle brackets. For an MR, use a file permalink at the reviewed commit with the host's line anchor. Use a verified link target for the reviewed source.

### Example

```markdown
### 2 ｜ `P2` 验证缺口 · 首页 Pro 版下载统计漏记时，现有测试可能仍会通过

- **问题**  如果首页 Pro 版的下载点击漏记，团队看到的点击次数会偏低，发布前的测试也可能漏掉这个问题。现有测试只搜索 `App.tsx` 里的文字，即使点击按钮没有触发统计，测试也可能通过。 [open-3d-studio/scripts/test-analytics.mjs:86](REVIEWED_FILE_URL#L86)
- **修改**  让测试实际触发下载入口，再检查统计记录的版本、入口位置和触发方式（`edition`、`placement`、`trigger`）。 [open-3d-studio/scripts/test-analytics.mjs:86](REVIEWED_FILE_URL#L86)
- **验证**  在本地运行修改后的下载入口用例，用测试替身收集统计事件。触发首页 Pro 版下载后，应收到一条来自该入口的点击事件。再分别模拟漏掉上报和填错入口位置，两种情况下用例都应失败。
```

`REVIEWED_FILE_URL` stands for the permalink to the reviewed file in this example.

### Priority and type

Priority reflects the actual consequence, affected scope, and available recovery.

| Priority | When to use it | Example |
| --- | --- | --- |
| **P0** | Confirmed impact blocks merge, such as data loss, a broken required build, or a broadly unusable core flow with no practical recovery. | The reviewed change prevents existing projects from loading in the supported format. |
| **P1** | Significant issue to fix before merge, including a broken branch for a supported group or a failure path with no usable recovery. | After a checkout timeout, touch users cannot exit the overlay. |
| **P2** | The flow is still usable, or the improvement primarily affects consistency and maintenance. | A download menu loses its expanded highlight while its actions remain available. |

Choose the closest primary type independently of priority.

- **Defect (缺陷)** — Implemented behavior is wrong or regresses an existing interaction.
- **Missing functionality (功能缺失)** — A required action, state, or recovery path is absent. Cite the brief, contract, or existing flow that establishes the requirement.
- **Convention violation (规范不符)** — A specific repository requirement is violated. Cite it and any relevant exception.
- **Maintainability (可维护性)** — The code can be easier to understand, reuse, or change while preserving intended behavior.
- **Verification gap (验证缺口)** — A concrete check is missing or fails to exercise what it claims to cover. Identify the behavior and assertion to add or correct.

## Flow summary and check coverage

When several flows need different rechecks or the user asks for a flow summary, use one Markdown table with columns **Feature (功能)**, **User flow (用户流程)**, and **Impact and recheck (影响与复核)**. Prefix the feature name with `[主链路]` or `[次链路]` and put primary flows first. Include significant failure, cancellation, and retry paths. Use secondary flows for adjacent entry points or indirect effects from shared components, styles, or state.

Use one row per distinct flow. Give the entry-to-outcome sequence and the affected step. Reference the finding number for its repair check. Combine entries with the same effect. When a single flow is clear from the findings, leave the recheck there. For changes without a direct user entry, summarize any supported indirect impact in the relevant finding.

Close with one short coverage note in the user's language. Say which behavior the checks exercised and reference the finding or local check the submitter can use for any remaining verification. If a failed or blocked check affects a conclusion, include its reason with the relevant finding or flow. Provide a separate command log only when requested or needed to explain a result. Mark pointer input, focus, and rendered behavior as verified only when the evidence exercises them.

```markdown
| 功能 | 用户流程 | 影响与复核 |
| --- | --- | --- |
| [主链路]充值到账 | 账号菜单 → 充值 → 支付或取消 → 返回 | 超时后关闭弹窗，确认可再次打开（第 1 条）。 |
| [次链路]下载安装包 | 悬停下载按钮或打开选项菜单 | 复核悬停和展开状态（第 3 条）。 |

**已验证**  命令行检查通过，覆盖接口约定和构建产物。

**提交者自验**  按第 1 条模拟支付超时，检查关闭弹窗后能否重新进入充值流程。
```
