// Proxy de latencia SOLO local: node delay-proxy.cjs tcp|http <puertoEscucha> <host:puertoDestino> <msPorSentido>
const net=require('net'), http=require('http');
const [,, mode, listen, target, ms]=process.argv; const [th,tp]=target.split(':'); const d=+ms;
if(mode==='tcp'){
  net.createServer(c=>{ const s=net.connect(+tp,th);
    const pipe=(a,b)=>{ a.on('data',buf=>setTimeout(()=>b.writable&&b.write(buf),d)); a.on('end',()=>setTimeout(()=>b.end(),d)); a.on('error',()=>b.destroy()); };
    pipe(c,s); pipe(s,c); }).listen(+listen,'127.0.0.1');
} else {
  http.createServer((req,res)=>{ setTimeout(()=>{ const p=http.request({host:th,port:+tp,path:req.url,method:req.method,headers:req.headers},r=>{ setTimeout(()=>{res.writeHead(r.statusCode,r.headers); r.pipe(res);},d); }); p.on('error',()=>{res.statusCode=502;res.end();}); req.pipe(p); },d); }).listen(+listen,'127.0.0.1');
}
