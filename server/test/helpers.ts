import request from 'supertest';
import { createApp } from '../src/app.js';

export const app = createApp();

let n = 0;
/** Signs up a new business and returns an agent that keeps the session cookie. */
export async function signup(name = 'Owner') {
  n++;
  const agent = request.agent(app);
  const email = `owner${n}-${Date.now()}@example.com`;
  const r = await agent.post('/api/auth/signup').send({ name, email, password: 'password123', businessName: `Biz ${n}` });
  if (r.status !== 201) throw new Error(`signup failed ${r.status} ${JSON.stringify(r.body)}`);
  return { agent, email };
}
