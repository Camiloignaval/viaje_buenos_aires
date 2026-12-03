import { ConfigurationError } from './platformErrors.js';

const TRUE_VALUES = new Set(['1', 'true', 'yes', 'on']);
const FALSE_VALUES = new Set(['0', 'false', 'no', 'off']);
const warnedInvalidBooleans = new Set();

function readString(env, name, { required = false, defaultValue = '' } = {}) {
  const value = env[name];
  if (value == null || String(value).trim() === '') {
    if (required) throw new ConfigurationError(`Falta configurar ${name}.`, { variable: name });
    return defaultValue;
  }
  return String(value).trim();
}

export function readBoolean(env, name, defaultValue = false) {
  const raw = env[name];
  if (raw == null || String(raw).trim() === '') return defaultValue;
  const normalized = String(raw).trim().toLowerCase();
  if (TRUE_VALUES.has(normalized)) return true;
  if (FALSE_VALUES.has(normalized)) return false;
  // Un flag mal escrito (p. ej. "si") NO debe tumbar toda la API: se avisa una
  // vez por variable/valor y se usa el valor por defecto.
  const warningKey = `${name}=${normalized}`;
  if (!warnedInvalidBooleans.has(warningKey)) {
    warnedInvalidBooleans.add(warningKey);
    console.warn(
      `[platformConfig] ${name}="${raw}" no es booleano válido (usa true/false/1/0/yes/no/on/off). Se usa el valor por defecto: ${defaultValue}.`
    );
  }
  return defaultValue;
}

function readPositiveInteger(env, name, defaultValue) {
  const value = Number.parseInt(String(env[name] ?? '').trim(), 10);
  return Number.isInteger(value) && value > 0 ? value : defaultValue;
}

export function buildPlatformConfig(env = process.env) {
  return {
    app: {
      baseUrl: readString(env, 'APP_BASE_URL', { defaultValue: '' }),
      version: readString(env, 'APP_VERSION', { defaultValue: env.npm_package_version ?? '0.0.0' }),
      environment: readString(env, 'VERCEL_ENV', { defaultValue: env.NODE_ENV ?? 'development' }),
      commitSha: readString(env, 'VERCEL_GIT_COMMIT_SHA', { defaultValue: '' }),
    },
    database: {
      mongodbUri: readString(env, 'MONGODB_URI', { defaultValue: '' }),
    },
    auth: {
      jwtSecret: readString(env, 'ALAIA_JWT_SECRET', { defaultValue: '' }),
      authCodeSecret: readString(env, 'ALAIA_AUTH_CODE_SECRET', { defaultValue: '' }),
    },
    push: {
      vapidPublicKey: readString(env, 'VAPID_PUBLIC_KEY', { defaultValue: '' }),
      vapidPrivateKey: readString(env, 'VAPID_PRIVATE_KEY', { defaultValue: '' }),
      vapidSubject: readString(env, 'VAPID_SUBJECT', { defaultValue: '' }),
    },
    email: {
      resendApiKey: readString(env, 'RESEND_API_KEY', { defaultValue: '' }),
      from: readString(env, 'EMAIL_FROM', { defaultValue: '' }),
      replyTo: readString(env, 'EMAIL_REPLY_TO', { defaultValue: '' }),
      adminNotificationEmail: readString(env, 'ADMIN_NOTIFICATION_EMAIL', { defaultValue: '' }),
      feedbackNotificationEmail: readString(env, 'FEEDBACK_NOTIFICATION_EMAIL', { defaultValue: '' }),
      operationsAlertEmail: readString(env, 'OPERATIONS_ALERT_EMAIL', { defaultValue: '' }),
    },
    admin: {
      // Token para el Studio / endpoints /api/admin/**. Vacío ⇒ solo ADMIN_EMAILS.
      apiToken: readString(env, 'ADMIN_API_TOKEN', { defaultValue: '' }),
      // Lista separada por comas de correos con sesión que actúan como admin.
      emails: readString(env, 'ADMIN_EMAILS', { defaultValue: '' })
        .split(',')
        .map((email) => email.trim().toLowerCase())
        .filter(Boolean),
    },
    ai: {
      // Solo se expone SI hay clave: el valor nunca sale de process.env (el SDK
      // la recibe directo en lib/storyGeneration.js) para que no termine en logs.
      hasAnthropicApiKey: Boolean(readString(env, 'ANTHROPIC_API_KEY', { defaultValue: '' })),
      model: readString(env, 'ALAIA_AI_MODEL', { defaultValue: 'claude-sonnet-5-5' }),
      effort: readString(env, 'ALAIA_AI_EFFORT', { defaultValue: 'medium' }),
      // Presupuesto de tiempo por invocación: debe quedar por debajo del
      // maxDuration de api/index.js en vercel.json (300 s).
      timeBudgetMs: readPositiveInteger(env, 'ALAIA_AI_TIME_BUDGET_MS', 270_000),
    },
    flags: {
      enableFeedback: readBoolean(env, 'ENABLE_FEEDBACK', true),
      enableTransactionalEmails: readBoolean(env, 'ENABLE_TRANSACTIONAL_EMAILS', true),
      enableNewUserNotifications: readBoolean(env, 'ENABLE_NEW_USER_NOTIFICATIONS', false),
      enableFeedbackNotifications: readBoolean(env, 'ENABLE_FEEDBACK_NOTIFICATIONS', true),
      enableSystemAlerts: readBoolean(env, 'ENABLE_SYSTEM_ALERTS', false),
      enableTripFailureAlerts: readBoolean(env, 'ENABLE_TRIP_FAILURE_ALERTS', false),
      enableTripRequestNotifications: readBoolean(env, 'ENABLE_TRIP_REQUEST_NOTIFICATIONS', true),
      enableAiGeneration: readBoolean(env, 'ENABLE_AI_GENERATION', false),
      enableWeatherProvider: readBoolean(env, 'ENABLE_WEATHER_PROVIDER', false),
    },
  };
}

export function getPlatformConfig() {
  return buildPlatformConfig(process.env);
}

export function requireConfigValue(value, name) {
  if (!value) throw new ConfigurationError(`Falta configurar ${name}.`, { variable: name });
  return value;
}

export function getPublicVersionInfo(env = process.env) {
  const config = buildPlatformConfig(env);
  return {
    appVersion: config.app.version,
    environment: config.app.environment,
    commitSha: config.app.commitSha || null,
  };
}
