// Cloudflare Workers entry point.
// Runs the same Express app as src/server.js, but through Cloudflare's
// Node.js HTTP compatibility layer instead of a long-running Node server.
import { httpServerHandler } from 'cloudflare:node';
import app from './app.js';

const PORT = 8787;
app.listen(PORT);

export default httpServerHandler({ port: PORT });
