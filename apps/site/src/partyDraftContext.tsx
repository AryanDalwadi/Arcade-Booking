import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { emptyPartyDraft, mergePartyDraft, readPartyDraft, writePartyDraft, type PartyDraft } from './partyDraft';

type PartyDraftContextValue = {
  draft: PartyDraft;
  setDraft: (next: PartyDraft) => void;
  patchDraft: (patch: PartyDraft) => void;
  clearDraft: () => void;
};

const PartyDraftContext = createContext<PartyDraftContextValue | null>(null);

export function PartyDraftProvider({ children }: { children: ReactNode }) {
  const [draft, setDraftState] = useState<PartyDraft>(() => readPartyDraft());

  const setDraft = useCallback((next: PartyDraft) => {
    writePartyDraft(next);
    setDraftState(next);
  }, []);

  const patchDraft = useCallback((patch: PartyDraft) => {
    setDraftState((current) => {
      const next = mergePartyDraft(current, patch);
      writePartyDraft(next);
      return next;
    });
  }, []);

  const clearDraft = useCallback(() => {
    writePartyDraft(emptyPartyDraft());
    setDraftState(emptyPartyDraft());
  }, []);

  const value = useMemo(() => ({ draft, setDraft, patchDraft, clearDraft }), [clearDraft, draft, patchDraft, setDraft]);
  return <PartyDraftContext.Provider value={value}>{children}</PartyDraftContext.Provider>;
}

export function usePartyDraft() {
  const value = useContext(PartyDraftContext);
  if (value) return value;
  return {
    draft: readPartyDraft(),
    setDraft: writePartyDraft,
    patchDraft: (patch: PartyDraft) => writePartyDraft(mergePartyDraft(readPartyDraft(), patch)),
    clearDraft: () => writePartyDraft(emptyPartyDraft()),
  };
}
