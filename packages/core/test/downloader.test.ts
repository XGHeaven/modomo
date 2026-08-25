import * as fs from 'node:fs/promises'
import * as http from 'node:http'
import * as net from 'node:net'
import * as os from 'node:os'
import * as path from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { BuiltinDownloader } from '../src/downloader/builtin'

async function listen (server: http.Server): Promise<number> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  return (server.address() as net.AddressInfo).port
}

async function close (server: http.Server): Promise<void> {
  server.closeAllConnections()
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
}

test('downloads through an explicit HTTP proxy', async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'modomo-proxy-test-'))
  const target = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-length': '13' })
    res.end('proxy payload')
  })
  const targetPort = await listen(target)
  let proxyRequestCount = 0
  const proxy = http.createServer((req, res) => {
    proxyRequestCount += 1
    const targetUrl = new URL(req.url ?? '')
    const upstream = http.request(targetUrl, {
      method: req.method,
      headers: req.headers,
    }, (upstreamResponse) => {
      res.writeHead(upstreamResponse.statusCode ?? 502, upstreamResponse.headers)
      upstreamResponse.pipe(res)
    })
    req.pipe(upstream)
  })
  proxy.on('connect', (req, clientSocket, head) => {
    proxyRequestCount += 1
    const [host, port] = (req.url ?? '').split(':')
    const upstream = net.connect(Number(port), host, () => {
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      if (head.length > 0) upstream.write(head)
      upstream.pipe(clientSocket)
      clientSocket.pipe(upstream)
    })
  })
  const proxyPort = await listen(proxy)
  const downloader = new BuiltinDownloader({ proxy: `http://127.0.0.1:${proxyPort}` })
  onTestFinished(async () => {
    await downloader.close()
    await Promise.all([close(proxy), close(target), fs.rm(tempRoot, { recursive: true, force: true })])
  })

  const destination = path.join(tempRoot, 'model.bin')
  await downloader.downloadFile(`http://127.0.0.1:${targetPort}/model.bin`, destination)

  await expect(fs.readFile(destination, 'utf8')).resolves.toBe('proxy payload')
  expect(proxyRequestCount).toBeGreaterThan(0)
})

test('rejects unsupported proxy protocols', () => {
  expect(() => new BuiltinDownloader({ proxy: 'socks5://127.0.0.1:1080' }))
    .toThrow('unsupported_proxy_protocol:socks5:')
})
