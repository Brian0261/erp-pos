/**
 * SEC-SESSION-1D: contrato de sesion que los especimenes sin backend simulan. La credencial real es una cookie HttpOnly
 * (no visible para JavaScript); el navegador solo conserva un marcador NO secreto con la vinculacion publica y el CSRF
 * derivado llega en la cabecera de la verificacion. Todo valor es sintetico.
 */
/**
 * El marcador lleva el host dedicado del ERP como sufijo de entorno (`erp_pos_session:<host>`); dentro de la pagina se calcula
 * con `"erp_pos_session:" + location.hostname`. Este prefijo solo sirve para componer la clave desde Node con un host conocido.
 */
export const SESSION_MARKER_PREFIX = "erp_pos_session:";
export const sessionMarkerKey = (host: string) => SESSION_MARKER_PREFIX + host;
export const SESSION_BINDING_HEADER = "x-inktoy-session";
export const CSRF_REQUEST_HEADER = "x-xsrf-token";
/** Token CSRF sintetico con la forma que acepta el cliente (el servidor real lo deriva de la credencial). */
export const SYNTHETIC_CSRF = "synthetic-csrf-token-0123456789abcdefghijklmnopq";
/**
 * Cabeceras de una verificacion de sesion exitosa (`GET /auth/me`). El servidor real tambien envia `Cache-Control: no-store`;
 * se omite en los especimenes porque una respuesta no-store de `fetch` descalifica la pagina del back/forward cache y asi
 * dejaria de ejercitarse la restauracion desde cache que varios especimenes verifican.
 */
export const ME_HEADERS = { "x-inktoy-csrf": SYNTHETIC_CSRF } as const;
