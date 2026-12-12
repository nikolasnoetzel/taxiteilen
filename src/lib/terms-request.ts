// Receipt terms (spec H.3): the app-wide TermsGate asks for the new terms once
// and can be put off ("Später"), so existing fixed-price bookings stay usable
// without consent. The server refuses create, join and takeover of receipt
// rides with terms_update_required; those call sites ask again through here.
let requestedAt = 0;
const listeners = new Set<() => void>();

/** Open the terms dialog again (after a terms_update_required refusal). */
export function requestTermsConsent(): void {
  requestedAt = Date.now();
  for (const l of listeners) l();
}

export function subscribeTermsRequest(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function termsRequestedAt(): number {
  return requestedAt;
}
