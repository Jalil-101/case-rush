const http = require('node:http')
const fs = require('node:fs')
const os = require('node:os')
const port = Number(process.env.TRIVIA_PORT || 4190)
const files = new Map([
  ['/', ['text/html', fs.readFileSync(__dirname + '/index.html')]],
  ['/questions.js', ['text/javascript', fs.readFileSync(__dirname + '/questions.js')]]
])

http.createServer((request, response) => {
  const file = files.get(request.url)
  if (!file) return response.writeHead(404).end()
  response.writeHead(200, {
    'Content-Type': file[0] + '; charset=utf-8',
    'Cache-Control': 'no-store'
  }).end(file[1])
}).listen(port, '0.0.0.0', () => {
  for (const ip of Object.values(os.networkInterfaces()).flat()) {
    if (ip.family === 'IPv4') {
      console.log(ip.internal ? 'Local' : 'Network', 'http://' + ip.address + ':' + port + '/')
    }
  }
})
