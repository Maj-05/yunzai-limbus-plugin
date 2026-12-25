import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { LimbusService, formatResult } from './service.mjs'

// One request at a time over private pipes; no socket or bot identifiers.
// Return only the display text and the cursor needed by the AstrBot bridge.
const service = new LimbusService()
const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })
for await (const line of lines) {
  let reply
  try {
    if (Buffer.byteLength(line) > 8192) throw new Error('请求过大')
    const request = JSON.parse(line)
    const result = Object.hasOwn(request, 'command')
      ? service.command(request.command)
      : service.query(request)
    reply = { ok: true, text: formatResult(result).slice(0, 16000) }
    if (result.type === 'list') {
      const { kind, query, page, pages, items } = result
      reply.cursor = { kind, query, page, pages, ids: items.map(item => item.id) }
    }
  } catch (error) {
    reply = { ok: false, error: error.message }
  }
  if (!process.stdout.write(JSON.stringify(reply) + '\n')) await once(process.stdout, 'drain')
}
