import { sendEmail } from '../sendEmail.js';
import { StoryRequestEmail } from '../../../src/email/index.js';
import { getPlatformConfig } from '../../platformConfig.js';

/** Resumen legible (una línea por campo) a partir de brief.json. */
export function storyRequestSummary(json = {}) {
  const destination = json.destination ?? {};
  const dates = json.dates ?? {};
  const travelers = json.travelers ?? {};
  const budget = json.budget ?? {};
  const occasion = json.specialOccasion;
  const stay = json.accommodation;
  return {
    tripId: json.tripId,
    title: json.title,
    destination: [destination.cityName, destination.adminName, destination.countryName].filter(Boolean).join(', '),
    dates: dates.startDate
      ? `${dates.startDate} ${dates.arrivalTime ?? ''} → ${dates.endDate} ${dates.departureTime ?? ''} (${dates.timezone ?? '—'})`.replace(/\s+/g, ' ')
      : '',
    days: dates.days?.length,
    travelers: [travelers.expected, travelers.companionsLabel].filter(Boolean).join(' · '),
    names: travelers.names?.join(', '),
    reason: json.reasonLabel ?? json.reason,
    occasion: occasion ? [occasion.label ?? occasion.kind, occasion.date, occasion.note].filter(Boolean).join(' · ') : '',
    styles: json.styleLabels?.join(', '),
    pace: json.paceLabel ?? json.pace,
    budget: [budget.styleLabel ?? budget.style, budget.amount != null ? `${budget.amount} ${budget.currency ?? ''}`.trim() : null]
      .filter(Boolean)
      .join(' · '),
    accommodation: stay ? [stay.name, stay.address, stay.neighborhood].filter(Boolean).join(' · ') || stay.type : '',
    context: json.travelContext,
    owner: json.owner ? [json.owner.name, json.owner.email].filter(Boolean).join(' · ') : '',
  };
}

export async function sendStoryRequestEmail({ to, brief, prompt, idempotencyKey } = {}) {
  const config = getPlatformConfig();
  const tripJson = JSON.stringify(brief.json, null, 2);
  const appUrl = config.app.baseUrl;
  return sendEmail({
    to,
    subject: `Nueva historia por preparar: ${brief.json.title ?? brief.json.tripId}`,
    template: StoryRequestEmail,
    props: {
      summary: storyRequestSummary(brief.json),
      prompt,
      tripJson,
      appUrl,
      studioUrl: appUrl ? `${appUrl.replace(/\/+$/, '')}/admin.html` : '',
    },
    tags: [{ name: 'notification_type', value: 'trip_story_request' }],
    idempotencyKey,
    attachments: [{ filename: `trip-${brief.json.tripId}.json`, content: Buffer.from(`${tripJson}\n`, 'utf8') }],
  });
}
