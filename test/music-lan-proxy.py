"""Disposable TLS entrypoint for a single loopback server in the music LAN test."""
import asyncio
import ssl
import sys


async def main():
    upstream = int(sys.argv[1])
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain("server.pem", "server.key")

    async def relay(reader, writer):
        upstream_writer = None
        try:
            upstream_reader, upstream_writer = await asyncio.open_connection("127.0.0.1", upstream)

            async def forward(source, destination):
                while chunk := await source.read(65536):
                    destination.write(chunk)
                    await destination.drain()

            pipes = [asyncio.create_task(forward(reader, upstream_writer)),
                     asyncio.create_task(forward(upstream_reader, writer))]
            _, pending = await asyncio.wait(pipes, return_when=asyncio.FIRST_COMPLETED)
            for task in pending:
                task.cancel()
            await asyncio.gather(*pipes, return_exceptions=True)
        finally:
            if upstream_writer:
                upstream_writer.close()
            writer.close()

    async with await asyncio.start_server(relay, sys.argv[2], 0, ssl=context) as server:
        print(server.sockets[0].getsockname()[1], flush=True)
        # Closing the orchestrator's stdin or reaching the lease deadline ends
        # the listener even if the Node test exits before cleanup.
        await asyncio.wait_for(asyncio.to_thread(sys.stdin.buffer.read, 1), timeout=300)


if __name__ == "__main__":
    asyncio.run(main())
