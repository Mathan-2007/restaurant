import { createServer } from 'node:http';

const port = Number(process.env.RESTAURANTOS_SIMULATOR_PORT ?? 14318);
const server = createServer(async (request, response) => {
  response.setHeader('Content-Type', 'application/json');
  if (request.method !== 'POST' || request.url !== '/print') {
    response.writeHead(404).end(JSON.stringify({ error: 'Unknown print simulator endpoint' }));
    return;
  }
  try {
    let bytes = 0;
    let body = '';
    for await (const chunk of request) {
      bytes += chunk.length;
      if (bytes > 64 * 1024) throw new Error('Ticket too large');
      body += chunk.toString('utf8');
    }
    const { jobId, printerId, payload } = JSON.parse(body);
    if (![jobId, printerId, payload].every((value) => typeof value === 'string' && value.length > 0)) throw new Error('Invalid print job');
    response.end(JSON.stringify({ jobId, simulated: true, delivered: false }));
  } catch {
    response.writeHead(400).end(JSON.stringify({ error: 'Invalid print job' }));
  }
});
server.listen(port, '127.0.0.1', () => console.log(`RestaurantOS print simulator listening on ${port}`));
