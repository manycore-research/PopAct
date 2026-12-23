# Review report format

Write in the user's language. State the repository, target, reviewed head and merge base for an MR, or what the local diff covers. Use immutable revision links for MR evidence when available. Present findings in P0, P1, then P2 order. When findings exist, put the total and nonzero counts in the findings heading, for example `修改建议（共5条：P1(1)、P2(4)）`. Report an empty result plainly when the evidence supports no findings.

## Numbered findings

Use this layout for each independent repair. Start each heading with a plain number and render priority as a separate inline code label. Use the user's language for the title and type. Under the heading, use exactly three short bullets. The numbers identify items within this report and are referenced by the apply workflow.

```markdown
### 1 ｜ `P1` <类型> · <问题标题>

- **问题**  <brief description and relevant code with a path:line link>
- **修改**  <minimal code change and its path:line link>
- **验证**  <specific check and expected result>
```

- **Problem.** Combine the trigger and consequence with the relevant expression, symbol, or selector and an exact line link from the reviewed revision. Link the affected branch if behavior is missing and cite a repository rule if the finding depends on it.
- **Change.** Describe the intended code change and link to the edit locations, even when they match the problem anchors. For a missed component reuse, link the existing component and name the variant or composition that fits. A short inline snippet can show the replacement. For a proposed new file, name its path and link to current integration points.
- **Verification.** Give a concrete action, assertion, or command and its expected result. For example, "Trigger a timeout, close the panel, and confirm checkout can reopen." Keep status labels such as `待复核` and `pending` out of this bullet. Put actual results and verification limits in the report's shared coverage note.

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

## User-facing impact

Use one Markdown pipe table with columns **Feature (功能)**, **User flow (用户流程)**, and **Impact and recheck (影响与复核)**, in that order. Prefix the short feature name with the flow label in brackets and no intervening space, such as `[主链路]充值到账` or `[次链路]首页样式`. Put primary flows first. They cover the main user goal touched by the change, including significant failure, cancellation, and retry paths within that goal. Secondary flows cover adjacent entry points and indirect effects from shared components, styles, or state.

Use one row per distinct flow. Put the short feature name in **Feature** and the entry-to-outcome sequence in **User flow**. Mention the specific changed or affected step and reference repair checks by finding ID. Combine entries with the same effect. Keep code evidence in the findings. For changes without a direct user entry, summarize any indirect impact.

Summarize verification in one short coverage note below the table. Give the results that support the review and identify any remaining interaction checks. If a check fails or is blocked and affects a conclusion, include the check and reason with the relevant finding or flow. Provide a separate command log only when requested or needed to explain a result. Mark pointer input, focus, and rendered behavior as verified only when the evidence exercises them.

```markdown
| 功能 | 用户流程 | 影响与复核 |
| --- | --- | --- |
| [主链路]充值到账 | 账号菜单 → 充值 → 支付或取消 → 返回 | 超时后关闭弹窗，确认可再次打开（第 1 条）。 |
| [次链路]下载安装包 | 悬停下载按钮或打开选项菜单 | 复核悬停和展开状态（第 3 条）。 |

**Coverage**  CLI covers protocol and build output. Touch, focus return, and rendered states remain unverified.
```
