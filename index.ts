import process from 'node:process';

import homepage from './client/index.html';

const PORT = Number(process.env.PORT) || 3_457;
const isDev = process.env.NODE_ENV !== 'production';

const server = Bun.serve({
	port: PORT,
	idleTimeout: 255,
	development: isDev
		? {
				hmr: true,
				console: true,
			}
		: false,
	routes: {
		'/': homepage,
	},
});

console.log(`Template Lens on http://localhost:${server.port}`);
