import { createElement as h } from 'react';
import { sendEmail } from '../sendEmail.js';
import { AlaiaLayout, EmailCard, SectionTitle, styles, theme } from '../../../src/email/index.js';

function row(label, value) {
  if (value == null || value === '') return null;
  return h(
    'p',
    { style: { ...styles.text, margin: '8px 0' } },
    h('strong', { style: { color: theme.colors.textPrimary } }, `${label}: `),
    String(value),
  );
}

// Correo interno de operaciones: sin datos personales (solo userId).
export function SystemAlertEmail({ report = {}, appUrl = '' } = {}) {
  return h(
    AlaiaLayout,
    { previewText: `Error en Alaia: ${report.message ?? ''}`.slice(0, 90), appUrl },
    h(
      EmailCard,
      null,
      h(SectionTitle, null, 'Error inesperado en Alaia'),
      row('Origen', report.source),
      row('Tipo', report.name),
      row('Mensaje', report.message),
      row('Ruta', report.path),
      row('Huella', report.fingerprint),
      row('User ID', report.userId),
      row('Versión app', report.appVersion),
      row('Navegador', report.userAgent),
      row('Fecha', report.createdAt instanceof Date ? report.createdAt.toISOString() : report.createdAt),
      report.stack
        ? h(
            'pre',
            { style: { ...styles.text, fontSize: '12px', whiteSpace: 'pre-wrap', wordBreak: 'break-word' } },
            report.stack,
          )
        : null,
      h(
        'p',
        { style: { ...styles.text, color: theme.colors.textSecondary } },
        'Como máximo se envía un aviso por huella por hora. El detalle completo queda 30 días en la colección clientErrors.',
      ),
    ),
  );
}

export async function sendSystemAlertEmail({ to, report, appUrl, idempotencyKey } = {}) {
  return sendEmail({
    to,
    subject: `[Alaia] Error inesperado (${report?.source ?? 'desconocido'}): ${String(report?.message ?? '').slice(0, 80)}`,
    template: SystemAlertEmail,
    props: { report, appUrl },
    tags: [{ name: 'notification_type', value: 'system_alert' }],
    idempotencyKey,
  });
}
