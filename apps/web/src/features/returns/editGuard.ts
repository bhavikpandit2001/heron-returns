import { createContext, useContext, useEffect } from 'react';

/**
 * Lets the return's edit forms tell the page they hold unsaved changes, and that a save was
 * refused because someone else changed the return first. The page then holds back live
 * refreshes (which would replace the forms) and offers a reload instead.
 */
export interface EditGuard {
  reportDirty(part: 'details' | 'items', dirty: boolean): void;
  conflict(): void;
}

export const EditGuardContext = createContext<EditGuard>({
  reportDirty: () => undefined,
  conflict: () => undefined,
});

/** Reports this form's unsaved state while it is mounted. */
export function useReportDirty(part: 'details' | 'items', dirty: boolean) {
  const guard = useContext(EditGuardContext);
  useEffect(() => {
    guard.reportDirty(part, dirty);
    return () => guard.reportDirty(part, false);
  }, [guard, part, dirty]);
  return guard;
}
