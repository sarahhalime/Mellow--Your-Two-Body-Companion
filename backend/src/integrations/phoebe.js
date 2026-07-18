// TODO(sponsor): Phoebe productivity-agent hook.
// Call site when implemented: stateMachine.js endSession() → send the session
// summary (grabs, duration, reflection sentiment) after the journal closes.
import { log } from '../log.js';

export const enabled = Boolean(process.env.PHOEBE_API_KEY);

export async function sendSessionSummary(_summary) {
  throw new Error('phoebe integration not implemented yet (see integrations/README.md)');
}

if (!enabled) log('phoebe', 'no PHOEBE_API_KEY — seam dormant (expected)');
