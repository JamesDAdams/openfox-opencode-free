import { describe, it, expect, vi } from 'vitest'
import { OpenCodeFreeTransportAdapter } from '../src/transport.js'
import { OpenCodeFreeModelManager } from '../src/models-fetcher.js'

describe('OpenCodeFreeTransportAdapter', () => {
  it('streams response from OpenCode API correctly with impersonation headers', async () => {
    const mockModelManager = {
      getFreeModels: vi.fn().mockResolvedValue([
        { id: 'deepseek-v4-flash-free', name: 'DeepSeek V4 Flash Free' },
      ]),
    } as unknown as OpenCodeFreeModelManager

    const transport = new OpenCodeFreeTransportAdapter(mockModelManager)

    const sseChunks = [
      'data: {"id":"gen-123","choices":[{"delta":{"content":"Hello"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":" world"}}]}\n\n',
      'data: [DONE]\n\n',
    ]

    const mockResponseStream = new ReadableStream({
      start(controller) {
        for (const chunk of sseChunks) {
          controller.enqueue(new TextEncoder().encode(chunk))
        }
        controller.close()
      },
    })

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      body: mockResponseStream,
    })
    vi.stubGlobal('fetch', fetchMock)

    const events: any[] = []
    for await (const event of transport.stream({
      messages: [{ role: 'user', content: 'Hi' }],
    }, {
      providerId: 'opencode-free',
      model: 'deepseek-v4-flash-free',
      sessionId: 'test-session-123',
    } as any)) {
      events.push(event)
    }

    expect(fetchMock).toHaveBeenCalled()
    const [url, requestInit] = fetchMock.mock.calls[0]
    expect(url).toBe('https://opencode.ai/zen/v1/chat/completions')
    expect(requestInit.headers).toMatchObject({
      'User-Agent': 'opencode/1.0.0',
      'x-opencode-client': 'cli',
      'x-opencode-session': 'test-session-123',
      Authorization: 'Bearer public',
    })

    expect(events).toContainEqual({ type: 'text_delta', content: 'Hello' })
    expect(events).toContainEqual({ type: 'text_delta', content: ' world' })
    const doneEvent = events.find((e) => e.type === 'done')
    expect(doneEvent).toBeDefined()
    expect(doneEvent.response.content).toBe('Hello world')
  })

  it('sends an empty string, never null, for empty tool message content', async () => {
    const mockModelManager = {
      getFreeModels: vi.fn().mockResolvedValue([
        { id: 'deepseek-v4-flash-free', name: 'DeepSeek V4 Flash Free' },
      ]),
    } as unknown as OpenCodeFreeModelManager

    const transport = new OpenCodeFreeTransportAdapter(mockModelManager)

    const mockResponseStream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"ok"}}]}\n\n'))
        controller.close()
      },
    })

    const fetchMock = vi.fn().mockResolvedValue({ ok: true, body: mockResponseStream })
    vi.stubGlobal('fetch', fetchMock)

    for await (const _event of transport.stream(
      {
        messages: [
          { role: 'user', content: 'Run it' },
          {
            role: 'assistant',
            content: '',
            toolCalls: [{ id: 'call-1', name: 'run_command', arguments: { command: 'ls' } }],
          },
          { role: 'tool', content: '', toolCallId: 'call-1' },
        ],
      } as any,
      {
        providerId: 'opencode-free',
        model: 'deepseek-v4-flash-free',
        sessionId: 'test-session-123',
      } as any,
    )) {
      // consume stream
    }

    const [, requestInit] = fetchMock.mock.calls[0]
    const body = JSON.parse(requestInit.body)
    const toolMessage = body.messages.find((m: any) => m.role === 'tool')
    expect(toolMessage).toBeDefined()
    expect(toolMessage.content).toBe('')
    expect(toolMessage.content).not.toBeNull()
  })
})
