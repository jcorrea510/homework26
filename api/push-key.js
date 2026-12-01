// GET /api/push-key: the public half of the VAPID key, which the app needs
// to turn notifications on. null means the server isn't set up yet.
import { route } from './_lib.js';

export default route(['GET'], async () => ({ publicKey: process.env.VAPID_PUBLIC_KEY || null }));
