/**
 * Marcadores NO secretos de la sesion de este navegador (SEC-SESSION-1D). La credencial real es una cookie HttpOnly que
 * JavaScript no puede leer; aqui solo se guarda la vinculacion (identificador publico de la sesion) y un id de instancia
 * para que las pestanas se enteren de cambios de sesion (evento `storage`). Su presencia o contenido jamas autentica.
 *
 * El sufijo de entorno es el host dedicado del ERP (D22: un origen unico por entorno): dos entornos nunca comparten
 * marcador aunque el navegador reutilice el almacenamiento, y no exige una compilacion distinta por entorno.
 */
const environmentLabel = (): string => {
  try { return location.hostname.trim().toLowerCase() || 'local'; } catch { return 'local'; }
};

export const SESSION_ENVIRONMENT = environmentLabel();
export const SESSION_MARKER_KEY = `erp_pos_session:${SESSION_ENVIRONMENT}`;
/** Cierre de sesion solicitado pero no confirmado por el servidor: `{v:1,bindingId,userId,autoRetries}`. */
export const LOGOUT_PENDING_KEY = `erp_pos_logout_pending:${SESSION_ENVIRONMENT}`;
/** An explicit login must follow a formal rotation whose response was uncertain. */
export const ROTATION_UNCERTAIN_KEY = `erp_pos_rotation_uncertain:${SESSION_ENVIRONMENT}`;

/** Clave del bearer retirado: si aun existe en un navegador, se elimina sin leerla ni usarla. */
export const LEGACY_TOKEN_KEY = 'erp_pos_token';
