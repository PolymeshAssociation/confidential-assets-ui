/**
 * Every error class × operation, with the failure notice each operation showed before the
 * notices were written once (`failureNotice`): title, message, colour and `autoClose`. The
 * expected values are copied from `SettlementProvider.tsx`'s `failureNotice` and the catch
 * blocks of `AssetProvider.tsx`'s `createAsset`, `registerAsset` and `mintAsset` as they were.
 */
import { assetFailureNotice } from '@/context/asset/assetFailure';
import { instantSettlementRefusalNotice } from '@/context/settlement/instantSettlementRefusal';
import { legRefusalNotice } from '@/context/settlement/legRefusal';
import { settlementFailureNotice } from '@/context/settlement/settlementFailure';
import { MissingRoleClaimError } from '@/services/confidential/createAsset';
import {
  AlreadyRegisteredOnChainError,
  StateAlreadySavedError,
} from '@/services/confidential/registerAsset';
import { SettlementOutcomeUnknownError } from '@/services/confidential/settlement/createSettlement';
import { InstantSettlementRefusedError } from '@/services/confidential/settlement/executeInstantSettlement';
import { InstantSettlementUnavailableError } from '@/services/confidential/settlement/instantSettlementUnavailable';
import {
  InstantAffirmationUnavailableError,
  RevertUnavailableError,
} from '@/services/confidential/settlement/legPrechecks';
import { LegProofRefusedError } from '@/services/confidential/settlement/settlementHelpers';
import {
  StateNotSpendableError,
  StateStaleError,
} from '@/services/confidential/stateErrors';
import { StateInUseError } from '@/services/confidential/stateLock';
import { SignerChangedError } from '@/services/transaction/expectedSigner';
import { TransactionOutcomeUnknownError } from '@/services/transaction/outcome';
import { describe, expect, it } from 'vitest';

const ca = (name: string) => ({ section: 'confidentialAssets', name });
const cause = new Error('raw chain text');

/** One instance of every error class the providers tell apart, plus plain values. */
const ERRORS = {
  plainError: new Error('boom'),
  thrownString: 'a thrown string',
  signerChanged: new SignerChangedError('5Expected', '5Actual'),
  outcomeUnknown: new TransactionOutcomeUnknownError('lost'),
  settlementOutcomeUnknown: new SettlementOutcomeUnknownError(
    '0xref',
    new TransactionOutcomeUnknownError(),
  ),
  stateNotSpendable: new StateNotSpendableError(),
  stateStale: new StateStaleError(),
  stateInUse: new StateInUseError(),
  stateAlreadySaved: new StateAlreadySavedError(),
  alreadyRegistered: new AlreadyRegisteredOnChainError(),
  missingRoleClaim: new MissingRoleClaimError(cause),
  instantAffirmationUnavailable: new InstantAffirmationUnavailableError(
    'notPending',
    {} as never,
  ),
  instantSettlementUnavailable: new InstantSettlementUnavailableError('noLegs'),
  revertUnavailable: new RevertUnavailableError('sender' as never, 'tooLate'),
  legRefusedNone: new LegProofRefusedError(
    'senderAffirmation',
    ca('SomeOtherError'),
    cause,
  ),
  legRefusedEffect: new LegProofRefusedError(
    'instantReceiverAffirmation',
    ca('NotLastPendingAffirmation'),
    cause,
  ),
  instantRefusedNone: new InstantSettlementRefusedError(
    ca('InvalidProof'),
    '0xref',
    [],
    cause,
  ),
  instantRefusedEffect: new InstantSettlementRefusedError(
    ca('CurveTreeRootNotFound'),
    '0xref',
    [],
    cause,
  ),
} as const;
type ErrorKey = keyof typeof ERRORS;

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

interface Expected {
  title: string;
  message: string;
  color: string;
  autoClose: number | false;
}
const red = (title: string, e: unknown): Expected => ({
  title,
  message: msg(e),
  color: 'red',
  autoClose: false,
});
const yellow = (title: string, e: unknown): Expected => ({
  title,
  message: msg(e),
  color: 'yellow',
  autoClose: false,
});

/** `SettlementProvider`'s `failureNotice(err, failureTitle)`, as it was. */
function settlementBefore(key: ErrorKey, title: string): Expected {
  const e = ERRORS[key];
  switch (key) {
    case 'legRefusedNone':
    case 'legRefusedEffect': {
      const err = e as LegProofRefusedError;
      const n = legRefusalNotice(err.kind, err.dispatchError, err.message);
      return n.effect === 'none'
        ? { title, message: n.message, color: 'red', autoClose: false }
        : {
            title: 'Not completed',
            message: n.message,
            color: 'yellow',
            autoClose: false,
          };
    }
    case 'instantRefusedNone':
    case 'instantRefusedEffect': {
      const err = e as InstantSettlementRefusedError;
      const n = instantSettlementRefusalNotice(err.dispatchError, err.message);
      return n.effect === 'none'
        ? { title, message: n.message, color: 'red', autoClose: false }
        : {
            title: 'Not completed',
            message: n.message,
            color: 'yellow',
            autoClose: false,
          };
    }
    case 'signerChanged':
      return yellow('Nothing sent', e);
    case 'instantAffirmationUnavailable':
    case 'instantSettlementUnavailable':
    case 'revertUnavailable':
      return yellow('Not available', e);
    case 'outcomeUnknown':
    case 'settlementOutcomeUnknown':
      return yellow('Outcome unknown', e);
    case 'stateNotSpendable':
    case 'stateStale':
    case 'stateInUse':
      return yellow('Not available yet', e);
    default:
      return red(title, e);
  }
}

/** `createAsset`'s catch block, as it was. */
function createAssetBefore(key: ErrorKey): Expected {
  const e = ERRORS[key];
  if (key === 'signerChanged') return yellow('Nothing sent', e);
  return red(
    key === 'missingRoleClaim' ? 'Missing role claim' : 'Asset creation failed',
    e,
  );
}

/** `registerAsset`'s catch block, as it was. */
function registerAssetBefore(key: ErrorKey): Expected {
  const e = ERRORS[key];
  switch (key) {
    case 'outcomeUnknown':
    case 'settlementOutcomeUnknown':
      return yellow('Registration outcome unknown', e);
    case 'alreadyRegistered':
      return {
        title: 'Already registered on chain',
        message: msg(e),
        color: 'blue',
        autoClose: 8000,
      };
    case 'stateInUse':
    case 'stateAlreadySaved':
      return yellow('Not available yet', e);
    case 'signerChanged':
      return yellow('Nothing sent', e);
    default:
      return red('Registration failed', e);
  }
}

/** `mintAsset`'s catch block, as it was. */
function mintAssetBefore(key: ErrorKey): Expected {
  const e = ERRORS[key];
  switch (key) {
    case 'outcomeUnknown':
    case 'settlementOutcomeUnknown':
      return yellow('Mint outcome unknown', e);
    case 'stateInUse':
    case 'stateNotSpendable':
    case 'stateStale':
      return yellow('Not available yet', e);
    case 'signerChanged':
      return yellow('Nothing sent', e);
    default:
      return red('Minting failed', e);
  }
}

/** The notice as the provider shows it: `autoClose` false unless the notice sets one. */
function shown(n: {
  title: string;
  message: string;
  color: string;
  autoClose?: number;
}): Expected {
  return {
    title: n.title,
    message: n.message,
    color: n.color,
    autoClose: n.autoClose ?? false,
  };
}

const KEYS = Object.keys(ERRORS) as ErrorKey[];

/** Every failure title the settlement provider passes. */
const SETTLEMENT_TITLES = [
  'Create failed',
  'Settlement failed',
  'Affirmation failed',
  'Claim failed',
  'Update failed',
  'Revert failed',
  'Reject failed',
  'Mediator Affirmation failed',
  'Mediator Rejection Failed',
];

describe('settlementFailureNotice', () => {
  for (const title of SETTLEMENT_TITLES) {
    it.each(KEYS)(`${title}: %s`, (key) => {
      expect(shown(settlementFailureNotice(ERRORS[key], title))).toEqual(
        settlementBefore(key, title),
      );
    });
  }

  it('covers both refusal effects', () => {
    expect(settlementBefore('legRefusedNone', 'T').color).toBe('red');
    expect(settlementBefore('legRefusedEffect', 'T').color).toBe('yellow');
    expect(settlementBefore('instantRefusedNone', 'T').color).toBe('red');
    expect(settlementBefore('instantRefusedEffect', 'T').color).toBe('yellow');
  });
});

describe('assetFailureNotice', () => {
  it.each(KEYS)('createAsset: %s', (key) => {
    expect(shown(assetFailureNotice('create', ERRORS[key]))).toEqual(
      createAssetBefore(key),
    );
  });
  it.each(KEYS)('registerAsset: %s', (key) => {
    expect(shown(assetFailureNotice('register', ERRORS[key]))).toEqual(
      registerAssetBefore(key),
    );
  });
  it.each(KEYS)('mintAsset: %s', (key) => {
    expect(shown(assetFailureNotice('mint', ERRORS[key]))).toEqual(
      mintAssetBefore(key),
    );
  });

  it('is red exactly where the provider logged the failure before', () => {
    // createAsset logged every failure but a changed signer; register and mint only their
    // last, generic branch.
    for (const key of KEYS) {
      expect(assetFailureNotice('create', ERRORS[key]).color === 'red').toBe(
        key !== 'signerChanged',
      );
      expect(assetFailureNotice('register', ERRORS[key]).color === 'red').toBe(
        registerAssetBefore(key).title === 'Registration failed',
      );
      expect(assetFailureNotice('mint', ERRORS[key]).color === 'red').toBe(
        mintAssetBefore(key).title === 'Minting failed',
      );
    }
  });
});
