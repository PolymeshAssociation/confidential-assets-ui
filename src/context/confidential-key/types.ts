import type { DartApi } from '@/services/confidential/dartApi';
import type { ApiPromise } from '@polkadot/api';

export interface ConfidentialKey {
  alias: string;
  /** Account public key (hex) */
  publicKey: string;
  /** Encryption public key (hex) */
  encryptionPublicKey: string;
  /** DID this key is registered to on-chain (if any) */
  registeredDid?: string | null;
  /**
   * True when the last registration lookup failed (an RPC error): `registeredDid` then keeps the
   * status known before, which is not a confirmation that the key is unregistered.
   */
  registrationCheckFailed?: boolean;
  createdAt: number;
  /**
   * The account index the keys were derived at, or null when unknown (keys
   * imported from a secret key, or a key file without a derivation path).
   */
  account: number | null;
  /**
   * A key stored before DART v1. It can't be unlocked or selected; it can only
   * be renamed or deleted.
   */
  legacy: boolean;
}

export interface ConfidentialKeyContextValue {
  /** Usable (DART v1) keys. Legacy keys are in `legacyKeys`. */
  keys: ConfidentialKey[];
  /** Keys stored before DART v1: listed as unsupported, never selectable. */
  legacyKeys: ConfidentialKey[];
  /** Always true: the library is ready once its module has loaded. */
  isInitialized: boolean;
  /** True while a key is being encrypted or decrypted (scrypt). */
  isBusy: boolean;

  selectedKey: ConfidentialKey | null;
  /** Whether the selected key should be kept unlocked */
  keepUnlocked: boolean;
  /** Set whether the selected key should be kept unlocked */
  setKeepUnlocked: (value: boolean) => void;

  /** Derives keys from a mnemonic and stores them as a key file. */
  addKeyFromMnemonic: (params: {
    alias: string;
    mnemonic: string;
    passphrase?: string;
    account: number;
    password: string;
  }) => Promise<ConfidentialKey>;
  /** Restores keys from a raw secret key and stores them as a key file. */
  addKeyFromSecretKey: (params: {
    alias: string;
    secretKeyHex: string;
    password: string;
  }) => Promise<ConfidentialKey>;
  /** Checks a DART key file's password and stores the file. */
  addKeyFile: (params: {
    alias: string;
    keyFile: string;
    password: string;
  }) => Promise<ConfidentialKey>;

  /** Throws for a key that can't be selected here (a demo key off a development chain). */
  selectKey: (params: { publicKey: string }) => void;

  /**
   * True for a key of the guided demo (src/config/demoKeys.ts) while the demo gate of the
   * connected chain is not open: it can't be selected or unlocked, only deleted.
   */
  isKeyRefused: (publicKey: string) => boolean;

  /**
   * Runs `operation` with the selected key unlocked (asking for its password if needed), and
   * locks it afterwards unless it is kept unlocked.
   */
  executeWithKey: <T>(params: {
    operation: (dart: DartApi) => Promise<T>;
  }) => Promise<T>;

  /**
   * As `executeWithKey`, for any usable stored key (`publicKey`), selected or not, for one
   * operation: its prompt has no "keep unlocked" choice, and a key unlocked by it is locked when
   * `operation` ends. Unlocking it replaces the keys the worker held; a cancelled prompt leaves
   * them as they were, under their keep-unlocked window if any.
   */
  executeWithStoredKey: <T>(params: {
    publicKey: string;
    operation: (dart: DartApi) => Promise<T>;
    /**
     * For a caller that already holds the password: the key is opened with it, with no prompt.
     * A wrong password rejects as the prompt does.
     */
    password?: string;
  }) => Promise<T>;

  /**
   * Selects a stored key, unlocks it with `password` (no prompt) and starts the keep-unlocked
   * window, so a page opened next finds it unlocked. The keys held before are locked first.
   */
  selectAndUnlock: (params: {
    publicKey: string;
    password: string;
  }) => Promise<void>;

  lockKey: () => Promise<void>;
  deleteKey: (params: { publicKey: string }) => Promise<void>;
  renameKey: (params: { publicKey: string; newAlias: string }) => Promise<void>;
  refreshKeys: () => void;
  updateRegistrationStatus: (params: {
    publicKey: string;
    registeredDid: string | null;
  }) => void;
  checkAllRegistrations: (params: { polkadotApi: ApiPromise }) => Promise<void>;
  changeKeyPassword: (params: { publicKey: string }) => Promise<void>;
  /** Throws (InvalidPassword, ...) unless `password` opens the key's file. */
  verifyKeyPassword: (params: {
    publicKey: string;
    password: string;
  }) => Promise<void>;
  /** The stored DART key file JSON of a (non-legacy) key. */
  exportKey: (params: { publicKey: string }) => string;
}
