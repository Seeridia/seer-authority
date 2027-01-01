"use client";

import { createContext, type ReactNode, useContext, useState } from "react";
import type { Book, Rule } from "@/lib/policy";
import type { PolicyDraft } from "./policy-draft";

type ConditionSet = Book["sets"][number];
export type SetEdit = { base: PolicyDraft; original: ConditionSet; row: ConditionSet };
export type RuleEdit = {
  base: PolicyDraft;
  rule: Rule;
  row?: Rule;
  scope?: "copy" | "all";
  targetId?: string;
  picker?: { field: "include" | "require" | "exclude"; values: string[] };
};

// Only unsent policy input survives a temporary failure. The owning console
// session unmounts this provider on logout, rejection or a change of identity.
// Keep proofs, confirmations, simulations and server responses out of it.
function useInputs() {
  return {
    embedding: useState<{ origins: string[]; version: number }>(),
    draft: useState<PolicyDraft>(),
    previous: useState<PolicyDraft>(),
    discarded: useState<PolicyDraft>(),
    rule: useState<RuleEdit | null>(),
    condition: useState<SetEdit>(),
    selected: useState<string>(),
    view: useState<string>(),
  };
}

const Inputs = createContext<ReturnType<typeof useInputs> | null>(null);

export function PolicyWorkspace({ children }: { children: ReactNode }) {
  const inputs = useInputs();
  return <Inputs.Provider value={inputs}>{children}</Inputs.Provider>;
}

export function usePolicyInputs() {
  const inputs = useContext(Inputs);
  if (!inputs) throw new Error("Missing policy workspace");
  return inputs;
}
