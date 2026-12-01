// Web Worker wrapper around the data core (data-core.js). main.js answers the same calls on the main thread when
// a worker cannot start (some hosts block workers), so nothing here may be needed for the page to work.
import { handlers } from './data-core.js';

self.onmessage = async e => {
  const { id, op, args } = e.data;
  try {
    const h = handlers[op];
    if (!h) throw new Error('unknown op ' + op);
    const result = await h(args || {});
    self.postMessage({ id, result });
  } catch (err) {
    self.postMessage({ id, error: String(err && err.message || err) });
  }
};
self.postMessage({ id: 0, result: 'ready' });
