# Renderer review

Read the target repository's Renderer guidance and existing implementation. For PopAct, use the [Renderer instructions](../../../../src/renderer/AGENTS.md) and the [React, styles, and UI copy conventions](../../studio-code-style/references/layers.md#react-styles-and-ui-copy). Related repositories may use different primitives, tokens, and i18n APIs.

## Component reuse

1. **Find changed UI implementations by their role.** Scan added or materially changed components, custom markup, wrappers, rendered slots, templates, and imperative DOM. Follow imports or constructors to see what is actually rendered. Include forms, menus, dialogs, tabs, feedback, and loading or empty states as applicable. Compare with the base revision to establish which implementation decisions belong to the change.
2. **Find reusable candidates in the target repository.** Check its shared UI library, feature-owned components, and nearby screens with the same interaction. Inspect the component API, existing variants and slots, and one representative use where available. Consider composition when the shared primitive can supply part of the implementation and feature code can own the rest.
3. **Confirm the replacement fits.** Check the component's available runtime, semantics, state, customization and relevant input behavior. A menu needs the correct selection and focus behavior. An overlay may need portal ownership and focus recovery. For a component in another bundle, identify how it can be integrated and what changes that requires. Preserve documented exceptions and intentional behavior differences.
4. **Report actionable misses.** Cite the custom or repeated code and the existing component it should reuse, with the applicable variant or composition and the behavior to preserve. Classify a clear departure from a required local rule as a convention violation and other concrete reuse opportunities as maintainability. Collapse repeated instances when one repair addresses them. Keep successfully reused components out of the findings.

For example, a new floating export notification in the PopAct Renderer should use the existing `Toast` with `onClose` wired to dismiss the current notification. A field error rendered next to its input uses different placement and semantics, so compare it with the repository's inline feedback patterns.

## Styles and copy

- **Trace the state styles.** Find the component defaults and all declarations that compete with them. Follow scoped selectors, cascade layers, specificity, source order and portal mount points as applicable. Compare the changed state with the base revision. Check resting, hover, focus-visible, expanded, disabled, and busy states when relevant. A successful build confirms the stylesheet compiles. Inspect the compiled rules when the build transforms selectors or layers.
- **Check the token's role.** Find the canonical token or local convention for the intended foreground, surface, spacing, or state. Choose by semantic role across themes when several tokens share the same value. Keep a documented compatibility fallback or domain value when its constraints justify it. Cite the specific existing token before recommending substitution.
- **Trace visible and accessible copy.** Check the target dictionary and its consumers for labels, statuses, errors, and placeholders added by the change. When strings cross into a portal, iframe, or Electron bridge, confirm how locale selects the text. Preserve deliberate product names and protocol identifiers.

### Two CSS cases

- A new unlayered `background: transparent` applies to a download link and its menu trigger. Their accent background on hover and expansion was declared inside a layer. Both selectors match those states and the unlayered declaration has precedence. Report the state regression, link both rules, and propose preserving the state background in the compatibility rules. Confirm the declarations in generated CSS and record any interaction checks still outstanding.
- An account menu is rendered in a portal outside the page wrapper. An unlayered micro-app reset changes button text color. A tightly scoped account-menu rule restores the existing primary foreground token, and the comment explains the portal and cascade layer boundary. Verify the selector reaches the intended control and leaves unrelated controls alone. Treat the documented compatibility override as justified when those conditions hold.

## Interaction and state ownership

1. Locate the user entry, the settings or session needed to reach it, and the code that owns the current flow or request. Trace to the actual overlay, service, or bridge and back to the visible result.
2. Follow distinct success, pending, failure, cancellation, retry, and return paths that the code makes reachable. Check whether each applicable input method can activate, leave, and retry. For modal state, follow focus return, scroll locks, and disabled background controls through cleanup. A text instruction to close and retry requires a reachable close action for the affected input method.
3. Check which request, account, or project owns visible async state. Follow out-of-order completion, unmount, and context switches when the change can cross those boundaries. Confirm that pending flags and listeners clear and that stale results cannot affect the next interaction.
4. Look for other entry points when a shared control or selector changes. Report the reachable trigger, what the user experiences, and the smallest affected scope. Keep assumptions about external micro-app behavior, device input, and actual focus in the flow's coverage when the code or checks establish only part of the behavior.

Select checks that establish a claim. Typecheck and lint can establish conventions and types. A targeted Node test can exercise state or protocol logic. A source and build-output comparison can establish that an overriding declaration ships. Actual focus, rendered styles, or end-to-end interaction require evidence specific to that behavior.
