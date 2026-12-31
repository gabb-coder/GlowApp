// Sends the phone notifications that are waiting. The database calls this once a minute when there are any.
// The caller must know the "door" secret, which the database checks before it gives anything out.
import { send } from './send.js'

const url = Deno.env.get('SUPABASE_URL')
const secret = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')

async function call(name: string, args: unknown) {
  const answer = await fetch(`${url}/rest/v1/rpc/${name}`, {
    method: 'POST', headers: { apikey: secret!, Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' }, body: JSON.stringify(args),
  })
  if (!answer.ok) throw new Error(`${name} ${answer.status}`)
  const text = await answer.text()
  return text ? JSON.parse(text) : null
}

Deno.serve(async (request: Request) => {
  const door = request.headers.get('x-door')
  if (request.method !== 'POST' || !door) return new Response(null, { status: 404 })
  try {
    return Response.json({ sent: await send(call, door) })
  } catch (error) {
    console.error(String(error))
    return new Response(null, { status: 500 })
  }
})
