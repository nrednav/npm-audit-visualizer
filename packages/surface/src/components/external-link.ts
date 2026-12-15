const SAFE_PROTOCOLS = new Set(["http:", "https:"]);

/**
 * Only an http or https address may become a clickable link. An advisory URL
 * arrives in report JSON from outside the tool, so a scheme such as
 * javascript: or data: is shown as text and never as an action.
 */
export const safeExternalHref = (raw: string): string | null => {
  try {
    const url = new URL(raw);

    return SAFE_PROTOCOLS.has(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
};
