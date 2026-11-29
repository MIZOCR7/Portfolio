import { handleVerify } from '../../server/love/handlers.js'

/* POST { name, answer?, visitorId?, channel? } → pass | soft | fail.
   Matching, the Gemini judge, logging and notifications all happen here. */
export default handleVerify
