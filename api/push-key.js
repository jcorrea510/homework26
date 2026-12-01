// GET /api/push-key: the public push key the app needs to turn notifications
// on (made on first use). null means the database isn't connected yet.
import { route, vapidKeys } from './_lib.js';

export default route(['GET'], async () => {
  try {
    return { publicKey: (await vapidKeys()).publicKey };
  } catch (e) {
    console.error(e);
    return { publicKey: null, error: e.message };
  }
});
