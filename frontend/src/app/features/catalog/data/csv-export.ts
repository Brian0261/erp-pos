// Inicios que una hoja de cálculo toma por fórmula (OWASP, CSV Injection), incluidos los de ancho completo.
const FORMULA_START = "[=+\\-@＝＋－＠]";
// Saltos de línea, tabulaciones y demás controles: ninguno puede abrir otra fila ni otra celda.
const CONTROLS = /[\p{Cc}\u2028\u2029]+/gu;
const STARTS_AS_FORMULA = new RegExp(`^[\\s\\p{Cf}]*${FORMULA_START}`, "u");
// Con el separador «;» las comillas del CSV quedan como texto y cada «;» del valor abre una celda nueva.
const FORMULA_AFTER_SEMICOLON = new RegExp(`;(?=[\\s\\p{Cf}"]*${FORMULA_START})`, "gu");

/**
 * Celda de un CSV de consulta. Solo cambia la copia exportada, nunca el dato guardado. No es una protección universal:
 * una hoja de cálculo puede quitar el apóstrofo o las comillas al volver a guardar el archivo.
 */
export function csvCell(value: string | null): string {
  let text = (value ?? "").replace(CONTROLS, " ").replace(FORMULA_AFTER_SEMICOLON, ";'");
  if (STARTS_AS_FORMULA.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}
