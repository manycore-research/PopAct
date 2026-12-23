# Apply numbered repairs

Use this workflow after the developer requests numbered items from a review report. For an older report, use its original IDs. If the same report was reformatted, match the original item by number, title, and evidence. Read the report and identify its repository, revision or local scope, problem code, proposed edit locations, and expected outcome for each selected item. Resolve ambiguity about the report or target before editing. Establish the current branch and working changes so unrelated edits can be preserved.

## Locate and revalidate

1. Open the evidence and edit locations from the report. Find the same function, selector, component, or contract in the current code. Use the original line anchor as a starting point and match the symbol, surrounding code, caller, and observed problem before editing. For shifted lines, `rg -n` on a distinctive symbol or selector and a narrow file diff are usually enough.
2. Recheck the trigger and intended result in the current checkout. If a prior edit already satisfies the finding, mark it **already resolved** and cite current evidence. If the code moved in a way that leaves multiple plausible targets, or the current fix would require a product or contract decision, mark it **pending** with the reason. Continue with independent selected items.
3. Identify the minimal edit points and any tracked output that the target repository requires regenerating. When selected findings overlap, make a coherent patch and show which changes satisfy each ID. Preserve unrelated changes even when they share a file. If an unselected finding would require a separate behavioral change, leave it in the report.

For example, a report links to a layered hover rule and a later compatibility selector. An inserted comment moved both line numbers. Find both selectors in the current file, check that the overriding declaration still wins, then edit those declarations and preserve the unrelated comment. A competing selector that no longer overrides the state can support an **already resolved** result.

## Edit and verify

Apply the smallest changes that address the selected items. Use the repository's primitives and preserve existing behavior outside the requested repairs. Inspect the final diff for scope and run the relevant command-line checks. If an output should be regenerated, run the documented command and check that the generated diff matches the source changes. Run each shared check once when it covers several selected items.

Report each requested ID as **applied**, **already resolved**, or **pending**. Give the current changed file and line or the reason, checks run and their results, and any user-flow verification still outstanding. Use current anchors in the repair summary and keep the original report tied to its reviewed revision. Follow repository instructions for any requested commit or publication.
