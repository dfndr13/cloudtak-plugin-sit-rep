// Loads this plugin's API routes the way CloudTAK v14.21.1 and newer does, where a route
// without a `security` line stops the whole API from starting, and calls every route
// without a login. Needs a built CloudTAK API with the plugin installed:
//     node scripts/routes.mjs <CloudTAK>/api
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROUTE = 'plugin-area-report';
const PUBLIC = []; // routes that are meant to work without a login

const api = path.resolve(process.argv[2] || '.');
const require = createRequire(path.join(api, 'package.json'));
const load = async (file) => await import(pathToFileURL(file).href);
const express = (await load(require.resolve('express'))).default;
const Schema = (await load(require.resolve('@openaddresses/batch-schema'))).default;
const { securityHandlers, SECURITY_SCHEMES } = await load(path.join(api, 'dist/common/auth.js'));
const plugin = (await load(path.join(api, `dist/stateless/routes/${ROUTE}.js`))).default;

const config = {};
const app = express();
const router = express.Router();
app.use('/api', router);
// No document-wide `security`: that default is what CloudTAK v14.21.1 removed
const schema = new Schema(router, {
    logging: false,
    openapi: { components: { securitySchemes: SECURITY_SCHEMES } },
    securityHandlers: securityHandlers(config),
});

const routes = [];
for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
    const add = schema[method].bind(schema);
    schema[method] = async (url, options, ...handlers) => {
        routes.push({ method: method.toUpperCase(), url, security: options.security });
        // Only the login check is tested, so no route does any work
        return await add(url, { ...options, params: undefined, query: undefined, body: undefined, res: undefined }, ...handlers.map(() => (req, res) => { res.json({ reached: true }); }));
    };
}

await plugin(schema, config);
assert.ok(routes.length, 'the plugin added no routes');

const server = app.listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
for (const { method, url } of routes) {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api${url.replace(/:[A-Za-z]+/g, 'x')}`, { method });
    const want = PUBLIC.includes(`${method} ${url}`) ? 200 : 401;
    console.log(`${res.status === want ? 'ok  ' : 'FAIL'} ${method} ${url}: ${res.status} without a login`);
    assert.equal(res.status, want, `${method} ${url}`);
}
server.close();
console.log(`${routes.length} routes load on CloudTAK v14.21.1 and newer`);
process.exit(0);
