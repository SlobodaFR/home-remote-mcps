import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { ConfigService } from '@nestjs/config';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CookidooLocalization,
  CookidooSessionRefusedError,
} from '../../domain/cookidoo/cookidoo-connector';
import { HttpCookidooConnector } from './http-cookidoo-connector';

const localization: CookidooLocalization = {
  countryCode: 'fr',
  language: 'fr-FR',
  url: 'https://cookidoo.example.test',
};

let server: Server | undefined;

async function connectorAnswering(status: number, body = 'nope') {
  server = createServer((_request, response) => {
    response.writeHead(status, { 'Content-Type': 'text/plain' });
    response.end(body);
  });
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const config = new ConfigService({
    COOKIDOO_CONNECTOR_URL: `http://127.0.0.1:${port.toString()}`,
    COOKIDOO_CONNECTOR_SECRET: 's',
  });
  return new HttpCookidooConnector(config);
}

afterEach(() => {
  server?.close();
  server = undefined;
});

describe('HttpCookidooConnector 401 handling', () => {
  it('turns a 401 on /call into a refused session', async () => {
    const connector = await connectorAnswering(401);
    await expect(
      connector.call('c', localization, 'get_user_info', {}),
    ).rejects.toBeInstanceOf(CookidooSessionRefusedError);
  });

  it('keeps the plain error for a 401 on /session/check', async () => {
    const connector = await connectorAnswering(401);
    const error: unknown = await connector
      .checkSession('c', localization)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(CookidooSessionRefusedError);
    expect((error as Error).message).toContain('401');
  });

  it('keeps the plain error for a 502 on /call', async () => {
    const connector = await connectorAnswering(502);
    const error: unknown = await connector
      .call('c', localization, 'get_user_info', {})
      .catch((e: unknown) => e);
    expect(error).not.toBeInstanceOf(CookidooSessionRefusedError);
    expect((error as Error).message).toContain('502');
  });
});
