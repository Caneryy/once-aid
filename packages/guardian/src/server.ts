import { createServer, type IncomingMessage, type Server } from 'node:http'
import { GuardianError, type EvaluationRequest, type Guardian } from '@once/core'

const MAX_BODY = 4_096

/** `POST /evaluate` and `GET /health`. Nothing is logged about requests. */
export function guardianServer(guardian: Guardian): Server {
  return createServer(async (req, res) => {
    const reply = (status: number, body?: unknown) => {
      res.writeHead(status, {
        'content-type': 'application/json',
        // Authentication is a signature in the body, not a cookie.
        'access-control-allow-origin': '*',
        'access-control-allow-headers': 'content-type',
      })
      res.end(body === undefined ? undefined : JSON.stringify(body))
    }
    try {
      if (req.method === 'OPTIONS') return reply(204)
      if (req.method === 'GET' && req.url === '/health') return reply(200, { guardian: guardian.index })
      if (req.method !== 'POST' || req.url !== '/evaluate') return reply(404, { error: 'Not found' })
      reply(200, await guardian.evaluate(parseRequest(await readBody(req))))
    } catch (e) {
      if (e instanceof GuardianError) reply(e.status, { error: e.message })
      else reply(502, { error: 'Could not reach the ledger' })
    }
  })
}

async function readBody(req: IncomingMessage): Promise<string> {
  let body = ''
  for await (const chunk of req) {
    body += chunk
    if (body.length > MAX_BODY) throw new GuardianError(413, 'Request too large')
  }
  return body
}

function parseRequest(text: string): EvaluationRequest {
  let v: Record<string, unknown>
  try {
    v = JSON.parse(text)
  } catch {
    throw new GuardianError(400, 'Invalid JSON')
  }
  const ok =
    typeof v?.contractId === 'string' &&
    Number.isInteger(v.response) &&
    typeof v.org === 'string' &&
    typeof v.blinded === 'string' &&
    typeof v.timestamp === 'number' &&
    typeof v.signature === 'string'
  if (!ok) throw new GuardianError(400, 'Invalid request')
  return v as unknown as EvaluationRequest
}
