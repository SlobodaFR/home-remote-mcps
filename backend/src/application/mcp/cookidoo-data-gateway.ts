import { Injectable } from '@nestjs/common';
import {
  CookidooConnector,
  CookidooDataResult,
  CookidooSessionRefusedError,
} from '../../domain/cookidoo/cookidoo-connector';
import { Credential } from '../../domain/credential/credential';
import { CredentialRepository } from '../../domain/credential/credential.repository';
import { CredentialCrypto } from '../../domain/shared/credential-crypto';
import {
  COOKIDOO_SERVICE,
  CookidooCredentialPayload,
} from '../credentials/save-cookidoo-connection.use-case';

export class CookidooNotConnectedError extends Error {
  constructor() {
    super(
      'No validated Cookidoo credential for this user. Connect Cookidoo in the web UI first.',
    );
  }
}

export class CookidooSessionExpiredError extends Error {
  constructor() {
    super(
      "La session Cookidoo a expiré. Demande à l'utilisateur de saisir de nouveau son compte Cookidoo dans l'interface web.",
    );
  }
}

const SESSION_EXPIRED_REASON =
  'Session Cookidoo expirée. Saisis de nouveau ton compte Cookidoo.';

/**
 * Loads the user's stored Cookidoo session cookies, runs a connector call
 * against them, and persists any rotated cookies the sidecar hands back -
 * so a live MCP call transparently keeps the vault's session fresh instead
 * of silently letting it go stale.
 *
 * Calls of one user run one at a time, in arrival order, and the credential
 * is read inside that turn: Cookidoo may rotate the cookies on every read,
 * so concurrent calls from the same cookies would overwrite each other's
 * fresh ones. When Cookidoo refuses the session (and a second check agrees),
 * the credential is marked failed so later calls stop reaching Cookidoo.
 */
@Injectable()
export class CookidooDataGateway {
  /** Tail of each user's queue; an entry lives only while calls are pending. */
  private readonly tails = new Map<string, Promise<void>>();

  constructor(
    private readonly credentialRepository: CredentialRepository,
    private readonly credentialCrypto: CredentialCrypto,
    private readonly cookidooConnector: CookidooConnector,
  ) {}

  run<T>(
    userId: string,
    call: (
      connector: CookidooConnector,
      payload: CookidooCredentialPayload,
    ) => Promise<CookidooDataResult<T>>,
  ): Promise<T> {
    const previous = this.tails.get(userId) ?? Promise.resolve();
    const result = previous.then(() => this.runNow(userId, call));
    const tail = result.then(
      () => undefined,
      () => undefined,
    );
    this.tails.set(userId, tail);
    void tail.then(() => {
      if (this.tails.get(userId) === tail) this.tails.delete(userId);
    });
    return result;
  }

  private async runNow<T>(
    userId: string,
    call: (
      connector: CookidooConnector,
      payload: CookidooCredentialPayload,
    ) => Promise<CookidooDataResult<T>>,
  ): Promise<T> {
    const credential = await this.credentialRepository.findByUserAndService(
      userId,
      COOKIDOO_SERVICE,
    );
    if (credential?.status !== 'ok' || !credential.encryptedTokens?.length) {
      throw new CookidooNotConnectedError();
    }

    const payload = JSON.parse(
      this.credentialCrypto.decrypt(credential.encryptedTokens),
    ) as CookidooCredentialPayload;

    let result: CookidooDataResult<T>;
    try {
      result = await call(this.cookidooConnector, payload);
    } catch (error) {
      if (error instanceof CookidooSessionRefusedError) {
        await this.handleRefusal(credential, payload, error);
      }
      throw error;
    }

    await this.saveRefreshedCookies(credential, payload, result);
    return result.data;
  }

  /** Always throws: the expiry error, or the original one when unsure. */
  private async handleRefusal(
    credential: Credential,
    payload: CookidooCredentialPayload,
    refusal: CookidooSessionRefusedError,
  ): Promise<never> {
    let check: CookidooDataResult<{ valid: boolean }>;
    try {
      check = await this.cookidooConnector.checkSession(
        payload.cookiesJson,
        payload.localization,
      );
    } catch {
      // Sidecar down or wrong internal secret: nothing proves the session is dead.
      throw refusal;
    }
    if (check.data.valid) {
      await this.saveRefreshedCookies(credential, payload, check);
      throw refusal;
    }
    await this.saveIfUnchanged(credential, (fresh) =>
      fresh.markFailed(SESSION_EXPIRED_REASON, new Date()),
    );
    throw new CookidooSessionExpiredError();
  }

  private async saveRefreshedCookies(
    credential: Credential,
    payload: CookidooCredentialPayload,
    result: CookidooDataResult<unknown>,
  ): Promise<void> {
    if (!result.refreshedCookiesJson) return;
    const refreshedPayload: CookidooCredentialPayload = {
      cookiesJson: result.refreshedCookiesJson,
      localization: payload.localization,
    };
    const encrypted = this.credentialCrypto.encrypt(
      JSON.stringify(refreshedPayload),
    );
    await this.saveIfUnchanged(credential, (fresh) =>
      fresh.markValidated(encrypted, new Date()),
    );
  }

  /**
   * Writes only if the credential still exists with the tokens this call
   * started from: it may have been deleted, or the user may just have
   * reconnected, and a stale write would resurrect or overwrite that.
   */
  private async saveIfUnchanged(
    read: Credential,
    change: (fresh: Credential) => void,
  ): Promise<void> {
    const fresh = await this.credentialRepository.findById(read.id);
    if (!fresh || fresh.encryptedTokens !== read.encryptedTokens) return;
    change(fresh);
    await this.credentialRepository.save(fresh);
  }
}
