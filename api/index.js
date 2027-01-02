'use strict';

/**
 * Vercel entry point. The Express app exported by server.js is itself a
 * (req, res) handler, so it can be the function vercel routes everything to.
 * Filesystem-backed state is skipped automatically when KV env vars exist.
 */
module.exports = require('../server');
