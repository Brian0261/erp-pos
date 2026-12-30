import { describe, expect, it } from "vitest";

import { csvCell } from "./csv-export";

const DANGEROUS = /^[=+\-@＝＋－＠\t\r\n]/;

/**
 * Lectura al estilo de Excel: la comilla solo agrupa si abre la celda; al cerrarla, el resto se añade tal cual hasta el
 * separador. Así un separador distinto del que usa el archivo deja las comillas como texto y parte los valores.
 */
function cells(csv: string, separator: string): string[] {
  const result: string[] = [];
  let cell = "";
  let quoted = false;
  let atStart = true;
  for (let index = 0; index < csv.length; index++) {
    const char = csv[index];
    if (quoted) {
      if (char !== '"') cell += char;
      else if (csv[index + 1] === '"') { cell += '"'; index++; }
      else quoted = false;
    } else if (atStart && char === '"') {
      quoted = true;
      atStart = false;
    } else if (char === separator || char === "\n" || char === "\r") {
      result.push(cell);
      cell = "";
      atStart = true;
    } else {
      cell += char;
      atStart = false;
    }
  }
  result.push(cell);
  return result;
}

/** Ninguna celda que la hoja de cálculo llegue a formar, ni sin sus espacios o marcas invisibles, empieza como fórmula. */
function executable(csv: string): string[] {
  return [",", ";"].flatMap((separator) =>
    cells(csv, separator).filter((cell) => DANGEROUS.test(cell) || DANGEROUS.test(cell.replace(/^[\s\p{Cf}]+/u, ""))));
}

const line = (...values: string[]) => [1, ...values.map(csvCell)].join(",");

describe("CSV de consulta: fórmulas y separadores", () => {
  it.each([
    "=1+1", "+1+1", "-1+1", "@SUMA(1;1)", "\t=1+1", "\r=1+1", "\n=1+1", "＝1+1", "＋1", "－1", "＠x",
    " =1+1", "\u00a0=1+1", "\u200b=1+1", "\u0000=1+1",
    "x;=1+1", "x; =1+1", 'x;"=1+1', 'x;""=1+1', "x;;+1", "x;＝1", "x,=1+1", 'x",=1+1', 'x";=1+1',
    "x\n=1+1", "x\r\n;=1+1", "x;\t@y",
  ])("no deja ninguna celda ejecutable con %j", (value) => {
    expect(executable(line(value, "siguiente"))).toEqual([]);
    expect(executable(line("anterior", value))).toEqual([]);
  });

  it("no deja ninguna celda ejecutable en ninguna combinación corta de caracteres problemáticos", () => {
    const atoms = ["=", "+", "-", "@", "＝", ";", ",", '"', "'", " ", "\t", "\n", "a"];
    let values = [""];
    const failures: string[] = [];
    for (let length = 1; length <= 4; length++) {
      values = values.flatMap((value) => atoms.map((atom) => value + atom));
      for (const value of values) {
        if (executable(line(value, "=1", value)).length) failures.push(value);
      }
    }
    expect(failures.slice(0, 10)).toEqual([]);
  });

  it("conserva el texto comercial legítimo y lo entrega en una sola celda", () => {
    for (const value of ["Cuaderno Ñandú A4", "Set 3-en-1", "Lápiz; rojo", 'Regla 12" acero', "Ana's", "Papel, 75 g", "20% más"]) {
      expect(cells(csvCell(value), ",")).toEqual([value]);
    }
  });

  it("deja una celda vacía cuando no hay valor", () => {
    expect(csvCell(null)).toBe('""');
  });
});
