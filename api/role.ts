// Vercel serverless function: POST /api/role — used by the Chaos Panel to revoke/restore permission.
import { BadRequest, handleRole } from '../server/handler.js';
import { getStore } from '../server/store.js';

type Req = { method?: string; body?: unknown };
type Res = { status(code: number): Res; json(body: unknown): void; setHeader(k: string, v: string): void };

export default async function handler(req: Req, res: Res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    res.status(200).json(await handleRole(getStore(), body as never));
  } catch (e) {
    if (e instanceof BadRequest || e instanceof SyntaxError) return res.status(400).json({ error: (e as Error).message });
    console.error(e);
    res.status(500).json({ error: 'role change failed' });
  }
}
