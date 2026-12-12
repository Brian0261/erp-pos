import { TestRequest } from '@angular/common/http/testing';

/**
 * Emulacion del contrato real del servidor para las pruebas de componentes (SEC-SESSION-1D): `GET /auth/me` responde con el
 * token CSRF de la sesion verificada en la cabecera `X-Inktoy-Csrf` (el contrato lo acredita `AuthHttpContractIntegrationTest`).
 * Importar este modulo en una especificacion hace que sus respuestas simuladas a esa verificacion incluyan la cabecera, igual
 * que el servidor, sin repetirla en cada `flush`. Las pruebas que ejercitan la ausencia del token NO deben importarlo.
 * Solo afecta a la especificacion que lo importa (los archivos de prueba se ejecutan aislados).
 */
const original = TestRequest.prototype.flush;

TestRequest.prototype.flush = function patchedFlush(this: TestRequest, body, opts = {}) {
  const verification = this.request.method === 'GET' && /\/auth\/me$/.test(this.request.url);
  const status = opts.status ?? 200;
  if (verification && status >= 200 && status < 300) {
    const headers = { 'X-Inktoy-Csrf': 'synthetic-csrf-token-0001', ...(opts.headers as Record<string, string> | undefined) };
    return original.call(this, body, { ...opts, headers });
  }
  return original.call(this, body, opts);
} as typeof TestRequest.prototype.flush;
