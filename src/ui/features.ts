/**
 * Features behind one compile-time switch each. A switch changes in this file, in a commit, with no env var, remote
 * config, setting or runtime toggle: the controller's ruling of 2026-10-09, implementing the owner's. How a feature is
 * turned on for an organiser who asks is the owner's call then. A screen reads its switch as the default of a prop, so
 * its tests can render either value without editing the one here. The route passes nothing, so what ships is what this
 * file says. (What viewers see had the other switch; the owner removed it on 2026-12-02, and with it the view.)
 */
export const FEATURES: { readonly recordSend: boolean } = {
  /**
   * Send record to Seazn (B7; R3 of the D3 findings design, owner 2026-10-11): on. Asked in the session on 2026-10-12
   * whether to turn Send record on with the endpoint on staging, the owner chose "On now (Recommended)". It posts to
   * the web's record contract (the D3 web brief §1). A production build answers "Can't send this record" (a 404)
   * until production has the endpoint. Off, Stream Settings
   * shows Share record alone, and the upload credential is never stored (the D3 fixes plan's ruling P10): the
   * composition root passes this to `createNativePorts`.
   */
  recordSend: true,
};
