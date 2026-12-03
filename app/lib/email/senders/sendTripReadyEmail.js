import { sendEmail } from '../sendEmail.js';
import { TripReadyEmail } from '../../../src/email/index.js';

export async function sendTripReadyEmail({ email, name, destination, startDate, endDate, tripUrl, appUrl, idempotencyKey } = {}) {
  return sendEmail({
    to: email,
    subject: `Tu historia en ${destination} ya está lista`,
    template: TripReadyEmail,
    props: { name, destination, startDate, endDate, tripUrl, appUrl },
    tags: [{ name: 'notification_type', value: 'trip_story_ready' }],
    idempotencyKey,
  });
}
