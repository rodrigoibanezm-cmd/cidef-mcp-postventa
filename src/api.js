import https from 'node:https';
import { validate } from './operations.js';

export function createApi({ baseUrl, apiKey, request = https.request, timeoutMs = 15000, maxBytes = 2 * 1024 * 1024 }) {
  if (!baseUrl || !apiKey || /[\r\n]/.test(apiKey)) throw new Error('POSTVENTA_API_CONFIG_REQUIRED');
  const base = new URL(baseUrl);
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash) throw new Error('INVALID_API_URL');
  return async (name, args) => {
    const body = Buffer.from(JSON.stringify(validate(name, args)));
    const url = new URL(base);
    url.searchParams.set('op', name);
    return new Promise((resolve, reject) => {
      const req = request(url, { method: 'GET', headers: {
        Authorization: apiKey, 'Content-Type': 'application/json', 'Content-Length': body.length, Accept: 'application/json'
      }}, res => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.destroy();
          return reject(new Error('UPSTREAM_HTTP_' + res.statusCode));
        }
        let bytes = 0;
        const chunks = [];
        res.on('data', chunk => {
          bytes += chunk.length;
          if (bytes > maxBytes) { reject(new Error('UPSTREAM_RESPONSE_TOO_LARGE')); res.destroy(); req.destroy(); }
          else chunks.push(chunk);
        });
        res.on('error', () => reject(new Error('UPSTREAM_UNAVAILABLE')));
        res.on('aborted', () => reject(new Error('UPSTREAM_UNAVAILABLE')));
        res.on('end', () => {
          try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
          catch { reject(new Error('UPSTREAM_INVALID_JSON')); }
        });
      });
      // Deadline applies even during DNS/TLS and to a slowly streaming response.
      const timer = setTimeout(() => { reject(new Error('UPSTREAM_TIMEOUT')); req.destroy(); }, timeoutMs);
      req.on('close', () => clearTimeout(timer));
      req.on('error', () => reject(new Error('UPSTREAM_UNAVAILABLE')));
      req.end(body);
    });
  };
}
