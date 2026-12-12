/**
 * Leaving /konto after the session ended on purpose (signed out everywhere,
 * account deleted): the page must not send the person to /auth?redirect=/konto
 * meanwhile. begin() before the session ends, abort() when it did not.
 */
export interface KontoExit {
  begin: () => void;
  abort: () => void;
}
