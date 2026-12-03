// Entry point so `node --test tests/server` (a folder, which Node 22 resolves
// to this file) runs the whole server suite. Each *.test.js file also runs on
// its own, and `node --test` with no arguments finds them by name.
import './schedule.test.js';
import './differential.test.js';
import './server.test.js';
