import { useCallback, useLayoutEffect, useRef, useState } from 'react';
/**
 * A ref that always holds the latest value, for callbacks handed to a processor's SDK once (buttons
 * rendered once per order, fields once per style), so they never call a stale prop. Written in a layout effect, before
 * the browser paints and before any passive effect, so no SDK callback in between reads the props of the render before.
 */
export function useLatest(value) {
    const ref = useRef(value);
    useLayoutEffect(() => {
        ref.current = value;
    });
    return ref;
}
/** Goes to `url` with the app's navigate (its router), else with a full page load. */
export function navigateTo(navigate, url) {
    if (navigate)
        navigate(url);
    else
        window.location.assign(url);
}
/**
 * Runs one submit at a time. The check is on a ref, not on `busy`: two clicks in the same tick both
 * see the old state, and a second submit could pay or save twice (useSaver does the same).
 */
export function useOneAtATime() {
    const running = useRef(false);
    const [busy, setBusy] = useState(false);
    const run = useCallback(async (fn) => {
        if (running.current)
            return;
        running.current = true;
        setBusy(true);
        try {
            await fn();
        }
        finally {
            running.current = false;
            setBusy(false);
        }
    }, []);
    return { busy, run };
}
//# sourceMappingURL=hooks.js.map