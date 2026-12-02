import { useEffect, useState } from "react";
import type { ComputerApplicationContext } from "@zcode/shared";
import { usePlatform } from "./usePlatform.js";

export function useComputerApplications(open: boolean) {
  const platform = usePlatform();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{
    apps: ComputerApplicationContext[];
    loading: boolean;
    error: boolean;
  }>({ apps: [], loading: true, error: false });
  useEffect(() => {
    if (!open) return;
    let active = true;
    setState({ apps: [], loading: true, error: false });
    void Promise.resolve()
      .then(() => {
        if (!platform.listComputerApplications) throw new Error("Unavailable");
        return platform.listComputerApplications();
      })
      .then((apps) => {
        if (active) setState({ apps, loading: false, error: false });
      })
      .catch(() => {
        if (active) setState({ apps: [], loading: false, error: true });
      });
    return () => {
      active = false;
    };
  }, [open, platform, attempt]);
  return { ...state, retry: () => setAttempt((value) => value + 1) };
}
