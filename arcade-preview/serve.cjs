const http = require('node:http')
const fs = require('node:fs')
const os = require('node:os')
const port = Number(process.env.ARCADE_PORT || 4178)
const page = fs.readFileSync(__dirname + '/index.html')
const script = fs.readFileSync(__dirname + '/questions.js')
http.createServer((req,res) => {
  if (req.url === '/questions.js') return res.writeHead(200, {'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'no-store'}).end(script)
  if (req.url !== '/') return res.writeHead(404).end()
  res.writeHead(200, {'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'})
  res.end(page)
}).listen(port,'0.0.0.0', () => {
  for (const ip of Object.values(os.networkInterfaces()).flat())
    if (ip.family === 'IPv4') console.log('http://' + ip.address + ':' + port + '/')
})


