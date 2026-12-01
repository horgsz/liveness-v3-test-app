"""LAN relay for the demo server when the macOS firewall blocks node.

Listens on 0.0.0.0:9443 / 0.0.0.0:9080 and pipes raw TCP to the node server on
127.0.0.1:8443 / 127.0.0.1:8080 (TLS passes through untouched). Run it with a
Python binary the firewall allows, e.g. Homebrew python@3.13:
  /opt/homebrew/Cellar/python@3.13/3.13.5/Frameworks/Python.framework/Versions/3.13/Resources/Python.app/Contents/MacOS/Python lan-relay.py
"""
import asyncio

ROUTES = {9443: 8443, 9080: 8080}


async def pipe(reader, writer):
    try:
        while data := await reader.read(65536):
            writer.write(data)
            await writer.drain()
    except (ConnectionError, OSError):
        pass
    finally:
        writer.close()


def handler(target_port):
    async def handle(client_r, client_w):
        try:
            up_r, up_w = await asyncio.open_connection('127.0.0.1', target_port)
        except OSError:
            client_w.close()
            return
        await asyncio.gather(pipe(client_r, up_w), pipe(up_r, client_w))
    return handle


async def main():
    servers = [await asyncio.start_server(handler(dst), '0.0.0.0', src) for src, dst in ROUTES.items()]
    for src, dst in ROUTES.items():
        print(f'relay 0.0.0.0:{src} -> 127.0.0.1:{dst}', flush=True)
    await asyncio.gather(*(s.serve_forever() for s in servers))


asyncio.run(main())
