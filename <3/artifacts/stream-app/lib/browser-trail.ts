// Each viewer opens with a visit already recorded. A redirect can change the
// first committed URL; replaceState can then announce that URL again.
export function browserTrail() {
  let current: string | undefined;
  return (url: string, isMainFrame = true) => {
    if (!isMainFrame || !/^https?:\/\//i.test(url)) return false;
    const href = new URL(url).href;
    const changed = current !== undefined && current !== href;
    current = href;
    return changed;
  };
}
