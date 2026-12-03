export const ERROR_CODES = Object.freeze({
  CONFIGURATION_ERROR: 'CONFIGURATION_ERROR',
  AUTHENTICATION_REQUIRED: 'AUTHENTICATION_REQUIRED',
  EMAIL_NOT_VERIFIED: 'EMAIL_NOT_VERIFIED',
  INCOMPLETE_PROFILE: 'INCOMPLETE_PROFILE',
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  RATE_LIMITED: 'RATE_LIMITED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  GONE: 'GONE',
  EMAIL_DELIVERY_ERROR: 'EMAIL_DELIVERY_ERROR',
  EXTERNAL_SERVICE_UNAVAILABLE: 'EXTERNAL_SERVICE_UNAVAILABLE',
  UNEXPECTED_ERROR: 'UNEXPECTED_ERROR',
});

export class PlatformError extends Error {
  constructor({
    code = ERROR_CODES.UNEXPECTED_ERROR,
    safeMessage = 'No pudimos completar esta acción.',
    internalMessage,
    statusCode = 500,
    retryable = false,
    severity = 'error',
    details,
  } = {}) {
    super(internalMessage ?? safeMessage);
    this.name = this.constructor.name;
    this.code = code;
    this.safeMessage = safeMessage;
    this.internalMessage = internalMessage ?? safeMessage;
    this.statusCode = statusCode;
    this.retryable = retryable;
    this.severity = severity;
    this.details = details;
  }
}

export class ConfigurationError extends PlatformError {
  constructor(message, details) {
    super({
      code: ERROR_CODES.CONFIGURATION_ERROR,
      safeMessage: 'La plataforma necesita completar su configuración.',
      internalMessage: message,
      statusCode: 503,
      retryable: false,
      severity: 'critical',
      details,
    });
  }
}

export class AuthenticationRequiredError extends PlatformError {
  constructor(message = 'Inicia sesión para continuar.') {
    super({
      code: ERROR_CODES.AUTHENTICATION_REQUIRED,
      safeMessage: message,
      statusCode: 401,
      retryable: false,
      severity: 'warning',
    });
  }
}

export class EmailNotVerifiedError extends PlatformError {
  constructor(message = 'Verifica tu correo antes de enviarnos una sugerencia.') {
    super({
      code: ERROR_CODES.EMAIL_NOT_VERIFIED,
      safeMessage: message,
      statusCode: 403,
      retryable: false,
      severity: 'warning',
    });
  }
}

export class IncompleteProfileError extends PlatformError {
  constructor(message = 'Completa tu nombre y país para continuar.') {
    super({
      code: ERROR_CODES.INCOMPLETE_PROFILE,
      safeMessage: message,
      statusCode: 422,
      retryable: false,
      severity: 'warning',
    });
  }
}

export class ValidationError extends PlatformError {
  constructor(message = 'Revisá los datos enviados.', details) {
    super({
      code: ERROR_CODES.VALIDATION_ERROR,
      safeMessage: message,
      statusCode: 400,
      retryable: false,
      severity: 'warning',
      details,
    });
  }
}

export class RateLimitError extends PlatformError {
  constructor(message = 'Espera un momento antes de volver a intentarlo.') {
    super({
      code: ERROR_CODES.RATE_LIMITED,
      safeMessage: message,
      statusCode: 429,
      retryable: true,
      severity: 'warning',
    });
  }
}

export class ForbiddenError extends PlatformError {
  constructor(message = 'No tienes permisos para esta acción.', details) {
    super({
      code: ERROR_CODES.FORBIDDEN,
      safeMessage: message,
      statusCode: 403,
      retryable: false,
      severity: 'warning',
      details,
    });
  }
}

export class NotFoundError extends PlatformError {
  constructor(message = 'No encontramos lo que buscás.', details) {
    super({
      code: ERROR_CODES.NOT_FOUND,
      safeMessage: message,
      statusCode: 404,
      retryable: false,
      severity: 'warning',
      details,
    });
  }
}

export class ConflictError extends PlatformError {
  constructor(message = 'Esta acción entra en conflicto con el estado actual.', details) {
    super({
      code: ERROR_CODES.CONFLICT,
      safeMessage: message,
      statusCode: 409,
      retryable: false,
      severity: 'warning',
      details,
    });
  }
}

export class GoneError extends PlatformError {
  constructor(message = 'Esto ya no está disponible.', details) {
    super({
      code: ERROR_CODES.GONE,
      safeMessage: message,
      statusCode: 410,
      retryable: false,
      severity: 'warning',
      details,
    });
  }
}

export class EmailDeliveryError extends PlatformError {
  constructor(message = 'No se pudo enviar el correo.', details) {
    super({
      code: ERROR_CODES.EMAIL_DELIVERY_ERROR,
      safeMessage: message,
      internalMessage: message,
      statusCode: 502,
      retryable: true,
      severity: 'error',
      details,
    });
  }
}

// Genérico para cualquier proveedor externo (tasas de cambio, clima, etc. a
// futuro): nunca debe filtrar detalles del proveedor al cliente.
export class ExternalServiceUnavailableError extends PlatformError {
  constructor(message = 'Un servicio externo no está disponible en este momento.', details) {
    super({
      code: ERROR_CODES.EXTERNAL_SERVICE_UNAVAILABLE,
      safeMessage: message,
      statusCode: 502,
      retryable: true,
      severity: 'warning',
      details,
    });
  }
}

export function isPlatformConfigurationError(error) {
  if (error instanceof ConfigurationError) return true;
  const message = String(error?.message ?? '');
  return (
    message.includes('MONGODB_URI') ||
    message.includes('ALAIA_JWT_SECRET') ||
    message.includes('ALAIA_AUTH_CODE_SECRET') ||
    message.includes('Cloudinary configurado') ||
    message.includes('proveedor de email') ||
    message.includes('CLOUDINARY_') ||
    message.includes('EMAIL_FROM') ||
    message.includes('RESEND_API_KEY')
  );
}

export const GENERIC_ERROR_MESSAGE = 'Ocurrió un error inesperado. Intenta de nuevo en unos minutos.';
export const INVALID_REQUEST_MESSAGE = 'Revisá los datos enviados.';

const PROGRAMMING_ERROR_TYPES = [TypeError, ReferenceError, RangeError, URIError, EvalError];

// Errores de infraestructura o de programación: su mensaje NUNCA debe llegar
// al cliente (puede traer detalles de Mongo, nombres de colecciones, stack…).
// Los `Error` planos con mensaje en español que lanzan las validaciones de
// lib/platformTrips.js, platformUsers.js, etc. siguen siendo 400 con su texto
// (son mensajes pensados para el usuario) hasta que migren a ValidationError.
export function isInternalError(error) {
  if (!error || typeof error !== 'object') return true;
  if (error instanceof PlatformError) return false;
  if (String(error.name ?? '').startsWith('Mongo')) return true;
  if (typeof error.code === 'number' || error.errorResponse) return true;
  if (typeof error.code === 'string' && /^E[A-Z_]+$/.test(error.code)) return true; // ECONNREFUSED, ETIMEDOUT…
  return PROGRAMMING_ERROR_TYPES.some((Type) => error instanceof Type);
}

export function platformErrorStatus(error, fallbackStatus = 400) {
  if (error instanceof PlatformError) return error.statusCode;
  if (isPlatformConfigurationError(error)) return 503;
  if (error instanceof SyntaxError) return 400; // JSON del body mal formado
  if (isInternalError(error)) return 500;
  return fallbackStatus;
}

export function platformErrorBody(error, fallbackMessage) {
  if (error instanceof PlatformError) {
    return {
      error: fallbackMessage ?? error.safeMessage,
      code: error.code,
    };
  }
  if (isPlatformConfigurationError(error)) {
    return { error: fallbackMessage ?? 'La plataforma necesita completar su configuración.', code: ERROR_CODES.CONFIGURATION_ERROR };
  }
  if (error instanceof SyntaxError) {
    return { error: INVALID_REQUEST_MESSAGE, code: ERROR_CODES.VALIDATION_ERROR };
  }
  if (isInternalError(error)) {
    return { error: GENERIC_ERROR_MESSAGE, code: ERROR_CODES.UNEXPECTED_ERROR };
  }
  return { error: fallbackMessage ?? error.message };
}

// Registro de 500 inesperados en `clientErrors` (+ alerta a operaciones).
// Import dinámico: lib/clientErrors.js depende de platformMongo, que a su vez
// importa este archivo. Best-effort y sin await: nunca demora ni rompe la
// respuesta (en serverless puede perderse si la función se congela antes).
function defaultReportServerError(error) {
  import('./clientErrors.js')
    .then(({ recordServerError }) => recordServerError(error))
    .catch(() => {});
}

export function sendPlatformError(
  res,
  error,
  { fallbackStatus = 400, fallbackMessage, logger = console, reportServerError = defaultReportServerError } = {},
) {
  const status = platformErrorStatus(error, fallbackStatus);
  if (status >= 500) {
    // El detalle real queda en los logs del servidor, nunca en la respuesta.
    logger.error('[platform] Error no controlado:', error);
  }
  // Solo el camino genérico (error interno/de programación → 500): los
  // PlatformError con status propio y la falta de configuración (503) son
  // estados esperados, no bugs.
  if (status === 500 && !(error instanceof PlatformError) && isInternalError(error)) {
    try {
      reportServerError(error);
    } catch {
      // nunca debe afectar la respuesta
    }
  }
  return res.status(status).json(platformErrorBody(error, fallbackMessage));
}
