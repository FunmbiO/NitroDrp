// Local stand-in for real S3's CORS behaviour, in front of moto (like dev/s3-edge.conf does with nginx, without Docker).
// Browser tests that upload from the page and read files back need it: moto alone sends no CORS headers.
//   node dev/s3-cors-edge.mjs   # listens on 127.0.0.1:5001, forwards to moto on :5000
// Set the API's NitroDrp__S3__PublicServiceUrl to http://127.0.0.1:5001 so presigned URLs point here.
import http from 'node:http'
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,PUT,HEAD', 'Access-Control-Allow-Headers': '*', 'Access-Control-Expose-Headers': 'ETag,Content-Length,Content-Range,Accept-Ranges', 'Access-Control-Max-Age': '3600' }
http.createServer((req, res) => {
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end() }
  const up = http.request({ host: '127.0.0.1', port: 5000, path: req.url, method: req.method, headers: { ...req.headers, host: '127.0.0.1:5001' } }, (r) => {
    const h = { ...r.headers }; for (const k of Object.keys(h)) if (k.toLowerCase().startsWith('access-control-')) delete h[k]
    res.writeHead(r.statusCode, { ...h, ...cors }); r.pipe(res)
  })
  up.on('error', () => { res.writeHead(502); res.end() })
  req.pipe(up)
}).listen(Number(process.env.PORT ?? 5001), '127.0.0.1')
