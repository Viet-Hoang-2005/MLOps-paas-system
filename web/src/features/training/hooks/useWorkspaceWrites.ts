import { useCallback, useRef } from "react";

export type WorkspaceWrite = <T>(action: () => Promise<T>) => Promise<T>;

export function useWorkspaceWrites(): WorkspaceWrite {
  const tail = useRef<Promise<void>>(Promise.resolve());
  return useCallback(<T>(action: () => Promise<T>) => {
    const next = tail.current.then(action);
    tail.current = next.then(
      () => {},
      () => {},
    );
    return next;
  }, []);
}
