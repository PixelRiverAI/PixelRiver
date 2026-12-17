import { readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { extname } from 'node:path';
import { studioFile, studioId, validSetting, studioPatch, patchSchema } from './studio-core.mts';
import { studioClient, previewBridge } from './studio-client.mts';
import { html, css } from './studio-layout.mts';

const mime: Record<string,string> = {
  '.js':'text/javascript', '.css':'text/css', '.wasm':'application/wasm', '.svg':'image/svg+xml',
  '.png':'image/png', '.webp':'image/webp', '.jpg':'image/jpeg', '.ogg':'audio/ogg', '.wav':'audio/wav',
  '.mp3':'audio/mpeg', '.json':'application/json', '.woff2':'font/woff2', '.glb':'model/gltf-binary',
};

export async function serveStudio(file: string) {
  if (!statSync(file).isFile() || statSync(file).size > 52 * 1024 * 1024) throw Error('Choose a local Studio export up to 52 MiB.');
  const { files, ...data } = studioFile(JSON.parse(readFileSync(file,'utf8')));
  const routes = new Map<string,[string,Buffer | string]>();
  routes.set('', ['text/html',html]);
  routes.set('studio.css',['text/css',css]);
  routes.set('studio.js',['text/javascript',[
    'const patchSchema=' + JSON.stringify(patchSchema) + ';',studioId,validSetting,studioPatch,studioClient,'studioClient();'
  ].join('\n')]);
  if (files) {
    const entries = Object.entries(files);
    if (entries.length > 512) throw Error('Too many preview assets.');
    for (const [name,encoded] of entries) {
      if (!/^assets\/[\w./-]+$/.test(name) || name.includes('..') || typeof encoded !== 'string') continue;
      routes.set('game/' + name,[mime[extname(name)] || 'application/octet-stream',Buffer.from(encoded,'base64')]);
    }
    // Build a new document. Imported HTML is never served verbatim.
    const entry = Buffer.from(files['index.html'] || '', 'base64').toString();
    const js = entry.match(/<script type="module" src="\.\/(assets\/[\w.-]+\.js)"/)?.[1];
    if (!js || !routes.has('game/'+js)) throw Error('Missing the playable entry. Try a settings-only export.');
    const styles = Array.from(entry.matchAll(/<link rel="stylesheet" href="\.\/(assets\/[\w.-]+\.css)"/g), m => '<link rel="stylesheet" href="'+m[1]+'">').join('');
    routes.set('game/', ['text/html','<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+styles+
      '<div id="root"></div><script src="bridge.js"></script><script type="module" src="'+js+'"></script>']);
    routes.set('game/bridge.js',['text/javascript','('+previewBridge.toString()+')()']);
  }
  routes.set('settings.json',['application/json',JSON.stringify({ ...data, playable: !!files })]);
  const base = '/'+randomBytes(24).toString('hex')+'/';
  let host = '';
  const server = createServer((req,res) => {
    const key = (req.url || '').split('?')[0].slice(base.length);
    const asset = routes.get(key);
    if (req.method !== 'GET' || req.headers.host !== host || !req.url?.startsWith(base) || !asset) {
      res.writeHead(404).end(); return;
    }
    const game = key.startsWith('game/');
    const path = 'http://'+host+base+'game/';
    const csp = game
      ? "sandbox allow-scripts; default-src 'none'; script-src "+path+"; style-src "+path+" 'unsafe-inline'; img-src "+path+" data: blob:; media-src "+path+" blob:; connect-src "+path+"; font-src "+path+"; frame-ancestors 'self'; form-action 'none'; base-uri 'none'"
      : "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'";
    if (game) res.setHeader('Access-Control-Allow-Origin','null');
    res.writeHead(200, {'Content-Type':asset[0],'Cache-Control':'no-store','Referrer-Policy':'no-referrer',
      'X-Content-Type-Options':'nosniff','Content-Security-Policy':csp});
    res.end(asset[1]);
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw Error('Cannot start Studio.');
  host = '127.0.0.1:'+addr.port;
  return {url:'http://'+host+base,server};
}
