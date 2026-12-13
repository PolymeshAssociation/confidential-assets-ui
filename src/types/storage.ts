/**
 * Confidential Key Storage Schema
 *
 * Storage format for DART confidential keys in localStorage, one record per
 * account public key.
 */

/**
 * A key stored by DART v1: the password-encrypted DART key file
 * (`encryptKeyFile` JSON, scrypt + XSalsa20-Poly1305) and its public keys.
 * The mnemonic is never stored.
 */
export interface ConfidentialKeyRecordV2 {
  version: 2;
  name: string;
  public: {
    account: string; // 0x hex (account public key)
    encryption: string; // 0x hex (encryption public key)
  };
  /** The DART key file JSON, as `encryptKeyFile` returned it. */
  keyFile: string;
  /**
   * The account index the keys were derived at (`m/44'/595'/{account}'/0/0`),
   * or null when unknown (keys imported from a secret key, or from a key file
   * without a derivation path).
   */
  account: number | null;
  metadata: {
    created: number; // Unix milliseconds
  };
}

/**
 * A key stored by the UI before DART v1 (a v0.1 seed, encrypted). DART v1
 * can't use these keys: the record is kept read-only so it can be listed as
 * unsupported, renamed or deleted.
 */
export interface LegacyConfidentialKeyRecord {
  version: 1;
  name: string;
  public: {
    account: string;
    encryption: string;
  };
  private: {
    format: 'seed-hex';
    encryption: 'scrypt-xsalsa20-poly1305';
    kdf: {
      function: 'scrypt';
      params: { N: number; p: number; r: number };
      salt: string; // base64
    };
    cipher: {
      algorithm: 'xsalsa20-poly1305';
      nonce: string; // base64
    };
    data: string; // base64
  };
  metadata: {
    created: number;
  };
}

export type AnyConfidentialKeyRecord =
  | ConfidentialKeyRecordV2
  | LegacyConfidentialKeyRecord;
