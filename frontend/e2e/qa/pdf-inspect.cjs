'use strict';
// Inspector de PDFs generados por pdfmake para los gates de SEC-HEADERS-1. No rasteriza ni ejecuta nada: lee la estructura del PDF
// (paginas y MediaBox, imagenes incrustadas con su filtro, espacio de color y mascara) y decodifica el texto con el ToUnicode de cada fuente.
//
// Es CommonJS a proposito: lo importan el spec de Playwright (que Playwright carga como CommonJS y no puede importar un modulo ESM con
// `import.meta`, como security-headers.mjs) y, por reexportacion, el oraculo ESM y sus pruebas con node:test.
const { inflateSync } = require('node:zlib');

const fail = code => { throw new Error(code); };

function parsePdfObjects(buffer) {
  const text = buffer.toString('latin1');
  const objects = new Map();
  const header = /(\d+) 0 obj\s*/g;
  for (let match = header.exec(text); match; match = header.exec(text)) {
    const start = match.index + match[0].length;
    const rest = text.slice(start, start + 6000);
    const dict = /^(<<[\s\S]*?>>)\s*(stream\r?\n|endobj)/.exec(rest);
    if (!dict) { header.lastIndex = start; continue; }
    const object = { dict: dict[1].replace(/\s+/g, ' ') };
    if (dict[2].startsWith('stream')) {
      const length = /\/Length (\d+)(?! \d+ R)/.exec(object.dict);
      if (!length) fail('SEC_HEADERS_PDF_STREAM_LENGTH');
      const from = start + dict[0].length;
      object.data = buffer.subarray(from, from + Number(length[1]));
      header.lastIndex = from + Number(length[1]);
    }
    objects.set(Number(match[1]), object);
  }
  return objects;
}

/** Contenido de un flujo ya sin el filtro Flate (solo se descomprimen los flujos que se leen: contenido de pagina y ToUnicode, no imagenes ni fuentes). */
function decoded(object) {
  if (!object?.data) return undefined;
  if (!/\/FlateDecode/.test(object.dict)) return object.data;
  try { return inflateSync(object.data); } catch { return fail('SEC_HEADERS_PDF_STREAM_INFLATE'); }
}

function cmapOf(stream) {
  const map = new Map();
  const text = stream.toString('latin1');
  const unicode = hex => String.fromCharCode(...(hex.match(/.{4}/g) ?? []).map(unit => parseInt(unit, 16)));
  for (const block of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const pair of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) map.set(parseInt(pair[1], 16), unicode(pair[2]));
  }
  for (const block of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const range of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:<([0-9a-fA-F]+)>|\[([^\]]*)\])/g)) {
      const low = parseInt(range[1], 16), high = parseInt(range[2], 16);
      if (range[3]) { const base = parseInt(range[3], 16); for (let code = low; code <= high; code++) map.set(code, String.fromCharCode(base + code - low)); }
      else [...range[4].matchAll(/<([0-9a-fA-F]+)>/g)].forEach((entry, index) => map.set(low + index, unicode(entry[1])));
    }
  }
  return map;
}

/**
 * Inspecciona un PDF generado por pdfmake: paginas (MediaBox), imagenes incrustadas (formato, espacio de color, mascara) y el
 * texto visible (se decodifican los glifos con el ToUnicode de cada fuente). No ejecuta ni rasteriza nada.
 */
function inspectPdf(bytes) {
  const buffer = Buffer.from(bytes);
  if (buffer.subarray(0, 5).toString('latin1') !== '%PDF-' || !buffer.subarray(-2048).toString('latin1').trimEnd().endsWith('%%EOF')) fail('SEC_HEADERS_PDF_SHAPE');
  const objects = parsePdfObjects(buffer);
  const pages = [];
  const images = [];
  const fontMaps = new Map();
  for (const [number, object] of objects) {
    if (/\/Subtype \/Image/.test(object.dict)) {
      images.push({
        width: Number(/\/Width (\d+)/.exec(object.dict)?.[1]), height: Number(/\/Height (\d+)/.exec(object.dict)?.[1]),
        filter: /\/Filter (?:\[ ?)?\/(\w+)/.exec(object.dict)?.[1] ?? 'none', colorSpace: /\/ColorSpace (?:\[ ?)?\/(\w+)/.exec(object.dict)?.[1] ?? 'none',
        hasSMask: /\/SMask/.test(object.dict), hasMask: /\/Mask/.test(object.dict),
      });
    }
    const font = /\/ToUnicode (\d+) 0 R/.exec(object.dict);
    if (/\/Type \/Font/.test(object.dict) && font && objects.get(Number(font[1]))?.data) fontMaps.set(number, cmapOf(decoded(objects.get(Number(font[1])))));
  }
  for (const object of objects.values()) {
    if (!/\/Type \/Page /.test(object.dict + ' ')) continue;
    const box = /\/MediaBox \[([^\]]+)\]/.exec(object.dict)?.[1].trim().split(/\s+/).map(Number);
    if (!box || box.length !== 4 || box.some(Number.isNaN)) fail('SEC_HEADERS_PDF_MEDIABOX');
    const resources = objects.get(Number(/\/Resources (\d+) 0 R/.exec(object.dict)?.[1]))?.dict ?? object.dict;
    const fonts = new Map([...resources.matchAll(/\/(F\d+) (\d+) 0 R/g)].map(entry => [entry[1], fontMaps.get(Number(entry[2]))]));
    const content = decoded(objects.get(Number(/\/Contents (\d+) 0 R/.exec(object.dict)?.[1])))?.toString('latin1') ?? '';
    let current;
    const pieces = [];
    for (const operation of content.matchAll(/\/(F\d+) [\d.]+ Tf|\[((?:<[0-9a-fA-F]*>|-?[\d.]+|\s)*)\]\s*TJ|<([0-9a-fA-F]*)>\s*Tj/g)) {
      if (operation[1]) { current = fonts.get(operation[1]); continue; }
      const hex = operation[2] !== undefined ? [...operation[2].matchAll(/<([0-9a-fA-F]*)>/g)].map(entry => entry[1]).join('') : operation[3];
      pieces.push((hex.match(/.{4}/g) ?? []).map(code => current?.get(parseInt(code, 16)) ?? '\uFFFD').join(''));
    }
    pages.push({ width: box[2] - box[0], height: box[3] - box[1], text: pieces.join(' ').replace(/\s+/g, ' ').trim() });
  }
  if (pages.length === 0) fail('SEC_HEADERS_PDF_NO_PAGES');
  return { pages, images, text: pages.map(page => page.text).join('\n') };
}

/** Perfiles de papel de la nota (note-model.ts NOTE_PROFILES, en puntos). */
const NOTE_PDF_PROFILES = Object.freeze({ a4: { width: 595.28, height: 841.89 }, ticket80: { width: 226.77 }, ticket58: { width: 164.41 } });

/**
 * El PDF de la nota esta entero: tamano de papel del perfil, un unico logo sin mascara de transparencia (A4: PNG RGB incrustado sin
 * decodificar; ticket: JPEG) y todo el texto esperado. No basta con una firma %PDF-: lo que se comprueba es el contenido.
 */
function assertNotePdf(inspection, { profile, expectedText }) {
  const paper = NOTE_PDF_PROFILES[profile];
  if (!paper) fail('SEC_HEADERS_PDF_PROFILE');
  for (const page of inspection.pages) {
    if (Math.abs(page.width - paper.width) > 0.01 || (paper.height !== undefined && Math.abs(page.height - paper.height) > 0.01)) fail('SEC_HEADERS_PDF_PAGE_SIZE');
  }
  // Una imagen con mascara de transparencia (un PNG con alfa) es lo que exigia decodificar pixeles en un Worker.
  if (inspection.images.some(image => image.hasSMask || image.hasMask)) fail('SEC_HEADERS_PDF_IMAGE_TRANSPARENCY');
  if (inspection.images.length !== 1) fail('SEC_HEADERS_PDF_IMAGE_COUNT');
  const [image] = inspection.images;
  if (profile === 'a4') {
    if (image.filter !== 'FlateDecode' || image.colorSpace !== 'DeviceRGB') fail('SEC_HEADERS_PDF_IMAGE_FORMAT');
  } else if (image.filter !== 'DCTDecode') fail('SEC_HEADERS_PDF_IMAGE_FORMAT');
  if (inspection.text.includes('\uFFFD')) fail('SEC_HEADERS_PDF_TEXT_UNDECODABLE');
  // pdfmake puede cortar una linea en un guion o entre piezas de texto: se compara sin espacios en blanco (el orden y los caracteres se conservan).
  const squash = text => text.replace(/\s+/g, '');
  const haystack = squash(inspection.text);
  for (const expected of expectedText) if (!haystack.includes(squash(expected))) fail('SEC_HEADERS_PDF_TEXT_MISSING');
  return inspection;
}

module.exports = { inspectPdf, assertNotePdf, NOTE_PDF_PROFILES };
