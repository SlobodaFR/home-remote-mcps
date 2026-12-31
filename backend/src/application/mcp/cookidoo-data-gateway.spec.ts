import { describe, expect, it } from 'vitest';
import {
  CookidooConnector,
  CookidooDataResult,
  CookidooLocalization,
  CookidooSessionRefusedError,
} from '../../domain/cookidoo/cookidoo-connector';
import { Credential } from '../../domain/credential/credential';
import { CredentialRepository } from '../../domain/credential/credential.repository';
import { CredentialCrypto } from '../../domain/shared/credential-crypto';
import { COOKIDOO_SERVICE } from '../credentials/save-cookidoo-connection.use-case';
import {
  CookidooDataGateway,
  CookidooNotConnectedError,
  CookidooSessionExpiredError,
} from './cookidoo-data-gateway';

const localization: CookidooLocalization = {
  countryCode: 'fr',
  language: 'fr-FR',
  url: 'https://cookidoo.example.test',
};

class PlainCrypto extends CredentialCrypto {
  encrypt(plain: string): string {
    return `enc:${plain}`;
  }
  decrypt(cipher: string): string {
    return cipher.slice(4);
  }
}

class MemoryRepository extends CredentialRepository {
  readonly rows = new Map<string, Credential>();
  saves = 0;
  findById(id: string): Promise<Credential | null> {
    return Promise.resolve(this.rows.get(id) ?? null);
  }
  findByUserAndService(userId: string): Promise<Credential | null> {
    return Promise.resolve(
      [...this.rows.values()].find((c) => c.userId === userId) ?? null,
    );
  }
  listByUser(): Promise<Credential[]> {
    return Promise.resolve([...this.rows.values()]);
  }
  save(credential: Credential): Promise<void> {
    this.saves += 1;
    this.rows.set(credential.id, credential);
    return Promise.resolve();
  }
  delete(id: string): Promise<void> {
    this.rows.delete(id);
    return Promise.resolve();
  }
}

class FakeConnector extends CookidooConnector {
  checkSessionImpl: () => Promise<CookidooDataResult<{ valid: boolean }>> =
    () => Promise.resolve({ data: { valid: true } });
  checkCalls = 0;
  login(): never {
    throw new Error('unused');
  }
  listLocalizations(): never {
    throw new Error('unused');
  }
  checkSession(): Promise<CookidooDataResult<{ valid: boolean }>> {
    this.checkCalls += 1;
    return this.checkSessionImpl();
  }
  call(): never {
    throw new Error('unused');
  }
}

function cookies(value: string): string {
  return `enc:${JSON.stringify({ cookiesJson: value, localization })}`;
}

function setup(users = ['u1']) {
  const repository = new MemoryRepository();
  for (const userId of users) {
    const credential = Credential.restore({
      id: `cred-${userId}`,
      userId,
      service: COOKIDOO_SERVICE,
      status: 'ok',
      encryptedTokens: cookies('c0'),
      lastError: null,
      lastTestedAt: null,
      createdAt: new Date(0),
      updatedAt: new Date(0),
    });
    repository.rows.set(credential.id, credential);
  }
  const connector = new FakeConnector();
  const gateway = new CookidooDataGateway(
    repository,
    new PlainCrypto(),
    connector,
  );
  return { repository, connector, gateway };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('CookidooDataGateway', () => {
  it('serializes calls of one user, the next one starting from the renewed cookies', async () => {
    const { gateway, repository } = setup();
    const seen: string[] = [];
    const firstGate = deferred<void>();

    const first = gateway.run('u1', async (_c, payload) => {
      seen.push(`first:${String(payload.cookiesJson)}`);
      await firstGate.promise;
      return { data: 'a', refreshedCookiesJson: 'c1' };
    });
    const second = gateway.run('u1', (_c, payload) => {
      seen.push(`second:${String(payload.cookiesJson)}`);
      return Promise.resolve({ data: 'b', refreshedCookiesJson: 'c2' });
    });

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(seen).toEqual(['first:c0']);
    firstGate.resolve();

    expect(await first).toBe('a');
    expect(await second).toBe('b');
    expect(seen).toEqual(['first:c0', 'second:c1']);
    expect(repository.rows.get('cred-u1')?.encryptedTokens).toBe(cookies('c2'));
  });

  it('lets the next call run after a failure, and keeps no state', async () => {
    const { gateway } = setup();
    const failing = gateway.run('u1', () => Promise.reject(new Error('boom')));
    const next = gateway.run('u1', () => Promise.resolve({ data: 'ok' }));
    await expect(failing).rejects.toThrow('boom');
    expect(await next).toBe('ok');
    expect(
      (gateway as unknown as { tails: Map<string, unknown> }).tails.size,
    ).toBe(0);
  });

  it('does not make different users wait for each other', async () => {
    const { gateway } = setup(['u1', 'u2']);
    const blocked = deferred<void>();
    const slow = gateway.run('u1', async () => {
      await blocked.promise;
      return { data: 'slow' };
    });
    expect(
      await gateway.run('u2', () => Promise.resolve({ data: 'fast' })),
    ).toBe('fast');
    blocked.resolve();
    expect(await slow).toBe('slow');
  });

  it('marks the credential failed and raises the expiry when the check confirms', async () => {
    const { gateway, repository, connector } = setup();
    connector.checkSessionImpl = () =>
      Promise.resolve({ data: { valid: false } });
    const refused = () => Promise.reject(new CookidooSessionRefusedError());

    await expect(gateway.run('u1', refused)).rejects.toBeInstanceOf(
      CookidooSessionExpiredError,
    );
    const stored = repository.rows.get('cred-u1');
    expect(stored?.status).toBe('failed');
    expect(stored?.lastError).toBe(
      'Session Cookidoo expirée. Saisis de nouveau ton compte Cookidoo.',
    );

    // Once failed, Cookidoo is no longer reached.
    let reached = false;
    await expect(
      gateway.run('u1', () => {
        reached = true;
        return Promise.resolve({ data: 1 });
      }),
    ).rejects.toBeInstanceOf(CookidooNotConnectedError);
    expect(reached).toBe(false);
    expect(connector.checkCalls).toBe(1);
  });

  it('keeps the credential and rethrows when the session is still valid, saving renewed cookies', async () => {
    const { gateway, repository, connector } = setup();
    connector.checkSessionImpl = () =>
      Promise.resolve({ data: { valid: true }, refreshedCookiesJson: 'c9' });

    await expect(
      gateway.run('u1', () =>
        Promise.reject(new CookidooSessionRefusedError()),
      ),
    ).rejects.toBeInstanceOf(CookidooSessionRefusedError);
    const stored = repository.rows.get('cred-u1');
    expect(stored?.status).toBe('ok');
    expect(stored?.encryptedTokens).toBe(cookies('c9'));
  });

  it('marks nothing and rethrows the original error when the check itself fails', async () => {
    const { gateway, repository, connector } = setup();
    connector.checkSessionImpl = () =>
      Promise.reject(new Error('sidecar down'));

    await expect(
      gateway.run('u1', () =>
        Promise.reject(new CookidooSessionRefusedError()),
      ),
    ).rejects.toBeInstanceOf(CookidooSessionRefusedError);
    expect(repository.rows.get('cred-u1')?.status).toBe('ok');
    expect(repository.saves).toBe(0);
  });

  it('does not retry the call', async () => {
    const { gateway, connector } = setup();
    connector.checkSessionImpl = () =>
      Promise.resolve({ data: { valid: false } });
    let calls = 0;
    await expect(
      gateway.run('u1', () => {
        calls += 1;
        return Promise.reject(new CookidooSessionRefusedError());
      }),
    ).rejects.toBeInstanceOf(CookidooSessionExpiredError);
    expect(calls).toBe(1);
  });

  it('does not recreate a credential deleted during the call', async () => {
    const { gateway, repository, connector } = setup();
    connector.checkSessionImpl = () =>
      Promise.resolve({ data: { valid: false } });

    await expect(
      gateway.run('u1', async () => {
        await repository.delete('cred-u1');
        return { data: 1, refreshedCookiesJson: 'c1' };
      }),
    ).resolves.toBe(1);
    await expect(
      gateway.run('u1', () => Promise.resolve({ data: 1 })),
    ).rejects.toBeInstanceOf(CookidooNotConnectedError);
    expect(repository.saves).toBe(0);
  });

  it('writes nothing when the user reconnected during the call', async () => {
    const { gateway, repository, connector } = setup();
    connector.checkSessionImpl = () =>
      Promise.resolve({ data: { valid: false } });
    const reconnect = (value: string) => {
      repository.rows.set(
        'cred-u1',
        Credential.restore({
          id: 'cred-u1',
          userId: 'u1',
          service: COOKIDOO_SERVICE,
          status: 'ok',
          encryptedTokens: cookies(value),
          lastError: null,
          lastTestedAt: null,
          createdAt: new Date(0),
          updatedAt: new Date(0),
        }),
      );
    };

    await expect(
      gateway.run('u1', () => {
        reconnect('new-login');
        return Promise.reject(new CookidooSessionRefusedError());
      }),
    ).rejects.toBeInstanceOf(CookidooSessionExpiredError);
    expect(repository.rows.get('cred-u1')?.status).toBe('ok');
    expect(repository.rows.get('cred-u1')?.encryptedTokens).toBe(
      cookies('new-login'),
    );

    await gateway.run('u1', () => {
      reconnect('newer-login');
      return Promise.resolve({ data: 1, refreshedCookiesJson: 'stale' });
    });
    expect(repository.rows.get('cred-u1')?.encryptedTokens).toBe(
      cookies('newer-login'),
    );
    expect(repository.saves).toBe(0);
  });

  it('refuses a user without an ok credential', async () => {
    const { gateway } = setup();
    await expect(
      gateway.run('nobody', () => Promise.resolve({ data: 1 })),
    ).rejects.toBeInstanceOf(CookidooNotConnectedError);
  });
});
