import { createElement as h } from 'react';
import { AlaiaLayout } from '../layouts/AlaiaLayout.js';
import { EmailCard } from '../components/EmailCard.js';
import { SectionTitle } from '../components/SectionTitle.js';
import { styles, theme } from '../theme.js';

// Correo interno al admin: todo lo necesario para pedirle a una IA el Story
// Package del viaje y publicarlo después desde Alaia Studio.

const codeBlock = {
  margin: '12px 0 0',
  padding: '12px',
  backgroundColor: theme.colors.background,
  border: `1px solid ${theme.colors.border}`,
  borderRadius: theme.radius.sm,
  fontFamily: 'Menlo, Consolas, monospace',
  fontSize: '12px',
  lineHeight: '18px',
  whiteSpace: 'pre-wrap',
  wordBreak: 'break-word',
  color: theme.colors.textPrimary,
};

const divider = { border: 0, borderTop: `1px solid ${theme.colors.border}`, margin: '20px 0' };

function row(label, value) {
  if (value == null || value === '') return null;
  return h(
    'p',
    { style: { ...styles.text, margin: '6px 0' } },
    h('strong', { style: { color: theme.colors.textPrimary } }, `${label}: `),
    String(value),
  );
}

export function StoryRequestEmail({ summary = {}, prompt = '', tripJson = '', studioUrl = '', appUrl = '' } = {}) {
  return h(
    AlaiaLayout,
    { previewText: `Nueva historia por preparar: ${summary.title ?? ''}`, appUrl },
    h(
      EmailCard,
      null,
      h(SectionTitle, null, 'Nueva historia por preparar'),
      row('Viaje', summary.title),
      row('Destino', summary.destination),
      row('Fechas', summary.dates),
      row('Días', summary.days),
      row('Personas', summary.travelers),
      row('Nombres', summary.names),
      row('Motivo', summary.reason),
      row('Ocasión especial', summary.occasion),
      row('Estilo', summary.styles),
      row('Ritmo', summary.pace),
      row('Presupuesto', summary.budget),
      row('Alojamiento', summary.accommodation),
      row('Contexto', summary.context),
      row('Creado por', summary.owner),
      row('Trip ID', summary.tripId),
      h('hr', { style: divider }),
      h('p', { style: { ...styles.text, margin: 0 } }, h('strong', null, 'Cómo seguir')),
      h(
        'p',
        { style: styles.textMuted },
        '1. Copia el prompt completo y pégalo en Claude o ChatGPT. 2. Guarda el JSON que devuelva. ',
        '3. En Alaia Studio, pega el JSON, valídalo y publícalo en este viaje. Los viajeros recibirán un aviso cuando esté lista.',
      ),
      studioUrl ? h('p', { style: styles.textMuted }, `Alaia Studio: ${studioUrl}`) : null,
      h('hr', { style: divider }),
      h('p', { style: { ...styles.text, margin: 0 } }, h('strong', null, 'Prompt para la IA (copiar completo)')),
      h('pre', { style: codeBlock }, prompt),
      h('hr', { style: divider }),
      h('p', { style: { ...styles.text, margin: 0 } }, h('strong', null, 'JSON del viaje')),
      h('pre', { style: codeBlock }, tripJson),
    ),
  );
}
