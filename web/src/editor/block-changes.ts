import type { Transaction } from "prosemirror-state";
import { AddMarkStep, RemoveMarkStep, ReplaceStep } from "prosemirror-transform";

// Only skip block work for edits confined to a single inline parent.
// Unknown steps may change a task's attributes or move content between rows.
export function changesBlocks(transaction: Transaction): boolean {
  return transaction.steps.some((step, index) => {
    if (step instanceof AddMarkStep || step instanceof RemoveMarkStep) return false;
    if (!(step instanceof ReplaceStep)) return true;
    const before = transaction.docs[index]!;
    const from = before.resolve(step.from);
    return !from.parent.inlineContent || !from.sameParent(before.resolve(step.to))
      || step.slice.openStart > 0 || step.slice.openEnd > 0
      || Boolean(step.slice.content.firstChild && !step.slice.content.firstChild.isInline);
  });
}
