import { createHash, createHmac } from 'node:crypto';

// Verificador SigV4 independiente de curl para las pruebas de los scripts de AWS; metrics-publisher.test.mjs lo ancla al ejemplo publicado por AWS.
export const sha = value => createHash('sha256').update(value).digest('hex');
const hmac = (key, value) => createHmac('sha256', key).update(value).digest();
export const sigV4 = ({ secret, method, path, query, headers, signed, body, date, scope }) => {
  const canonical = [method, path, query, ...signed.map(name => `${name}:${headers[name].trim().replace(/ +/g, ' ')}`), '', signed.join(';'), sha(body)].join('\n');
  const [day, region, service] = scope.split('/');
  const key = hmac(hmac(hmac(hmac(`AWS4${secret}`, day), region), service), 'aws4_request');
  return hmac(key, ['AWS4-HMAC-SHA256', date, scope, sha(canonical)].join('\n')).toString('hex');
};
