// GET → { signedIn } without a 401, so the page can check quietly on load.
import { json } from '../../src/lib/http.js';

export const onRequestGet = async ({ data }) => json({ signedIn: Boolean(data.user) });
