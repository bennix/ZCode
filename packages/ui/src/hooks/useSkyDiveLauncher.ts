import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useOptionalPlatform } from "./usePlatform.js";

const request = "zencode:open-skydive";

export function useSkyDiveLauncher(ready: boolean, unavailable: () => void) {
  const platform = useOptionalPlatform();
  const blocked = useRef(unavailable);
  useLayoutEffect(() => {
    blocked.current = unavailable;
  });
  useEffect(() => {
    if (!ready || !platform?.isDesktopRuntime) return;
    return platform.onOpenSkyDive?.(() => {
      if (window.dispatchEvent(new Event(request, { cancelable: true }))) blocked.current();
    });
  }, [platform, ready]);
}

export function useSkyDiveTarget(enabled: boolean, open: () => void) {
  const [reveal, setReveal] = useState(0);
  useLayoutEffect(() => {
    if (!enabled) return;
    const receive = (event: Event) => {
      if (document.querySelector(':modal:not([data-skydive]),[role="dialog"][data-state="open"]'))
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      open();
      setReveal((value) => value + 1);
    };
    window.addEventListener(request, receive);
    return () => window.removeEventListener(request, receive);
  }, [enabled, open]);
  return reveal;
}
