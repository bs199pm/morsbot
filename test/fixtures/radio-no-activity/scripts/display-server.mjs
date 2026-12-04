import {createServer} from 'node:http';
const server = createServer((req,res) => {res.setHeader('Content-Type','text/html'); res.end('<!doctype html><title>Radio without activity integration</title>');});
server.listen(Number(process.env.PORT),'127.0.0.1',() => console.log('Radio display: ready'));
