import { AssetAdminRefusedError } from '@/services/confidential/assetAdminErrors';
import type { AssetKeySet } from '@/services/confidential/assetKeys';
import { MissingRoleClaimError } from '@/services/confidential/createAsset';
import { AssetKeysChangedError } from '@/services/confidential/updateAssetKeys';
import { SignerChangedError } from '@/services/transaction/expectedSigner';
import { TransactionError } from '@/services/transaction/outcome';
import { describe, expect, it } from 'vitest';
import {
  AssetAdminOutcomeUnknownError,
  UPDATE_KEYS_MISSING_ROLE_CLAIM_MESSAGE,
  assetAdminFailure,
  assetAdminRefusalNotice,
} from '../assetAdminRefusal';

const END = 'Nothing changed; the fee was paid.';

describe('assetAdminRefusalNotice', () => {
  const notice = assetAdminRefusalNotice;

  it('NotAssetOwner for every action, no reload', () => {
    for (const action of ['freeze', 'unfreeze', 'updateKeys'] as const) {
      expect(notice(action, 'NotAssetOwner', 'x')).toEqual({
        message: `The signing account's identity does not own this asset. ${END}`,
        effect: 'none',
      });
    }
  });

  it('AssetMissing for every action, with a reload', () => {
    for (const action of ['freeze', 'unfreeze', 'updateKeys'] as const) {
      expect(notice(action, 'AssetMissing', 'x')).toEqual({
        message: `The chain has no asset with this ID. ${END}`,
        effect: 'reload',
      });
    }
  });

  it('AssetFrozenByRoot for freeze and unfreeze, with a reload', () => {
    for (const action of ['freeze', 'unfreeze'] as const) {
      expect(notice(action, 'AssetFrozenByRoot', 'x')).toEqual({
        message: `The network (Root) froze this asset, and only Root can change that. ${END}`,
        effect: 'reload',
      });
    }
  });

  it('AssetStateInvalid for every action', () => {
    expect(notice('updateKeys', 'AssetStateInvalid', 'x')).toEqual({
      message: `The chain could not build the asset's new state. ${END}`,
      effect: 'none',
    });
    expect(notice('freeze', 'AssetStateInvalid', 'x').effect).toBe('none');
  });

  it('the key update refusals', () => {
    expect(notice('updateKeys', 'NoAuditorsOrMediators', 'x')).toEqual({
      message: `An asset needs at least one auditor or mediator. ${END}`,
      effect: 'none',
    });
    expect(notice('updateKeys', 'EncryptionKeyMissing', 'x')).toEqual({
      message: `An auditor's or mediator's encryption key is not registered on chain. ${END}`,
      effect: 'none',
    });
    expect(notice('updateKeys', 'AccountMissing', 'x')).toEqual({
      message: `A mediator's account is not registered on chain. ${END}`,
      effect: 'none',
    });
    expect(notice('updateKeys', 'EncryptionKeyNotShared', 'x')).toEqual({
      message: `A mediator's encryption key is neither its account's own key nor a key shared with it. ${END}`,
      effect: 'none',
    });
    expect(notice('updateKeys', 'MissingRequiredClaim', 'x')).toEqual({
      message: `${UPDATE_KEYS_MISSING_ROLE_CLAIM_MESSAGE} ${END}`,
      effect: 'reload',
    });
  });

  it('anything else: the chain error copy, else the fallback; no reload', () => {
    expect(notice('freeze', 'InvalidProof', 'fallback')).toEqual({
      message: `The chain rejected the proof as invalid. ${END}`,
      effect: 'none',
    });
    expect(notice('freeze', 'SomethingNew', 'The fallback.')).toEqual({
      message: `The fallback. ${END}`,
      effect: 'none',
    });
    // A key update name on a freeze is not its row.
    expect(notice('freeze', 'NoAuditorsOrMediators', 'x').effect).toBe('none');
  });
});

describe('assetAdminFailure', () => {
  it('maps each error to its title, colour, message and effect', () => {
    const refusal = new TransactionError({
      stage: 'included',
      events: [],
      error: 'confidentialAssets.Mystery',
    });
    expect(
      assetAdminFailure(
        'freeze',
        new AssetAdminRefusedError('AssetFrozenByRoot', refusal),
      ),
    ).toEqual({
      title: 'Refused by the chain',
      color: 'red',
      message: `The network (Root) froze this asset, and only Root can change that. ${END}`,
      effect: 'reload',
    });
    expect(
      assetAdminFailure(
        'freeze',
        new AssetAdminRefusedError('Mystery', refusal),
      ).message,
    ).toBe(`confidentialAssets.Mystery ${END}`);
    expect(
      assetAdminFailure(
        'updateKeys',
        new MissingRoleClaimError(
          refusal,
          UPDATE_KEYS_MISSING_ROLE_CLAIM_MESSAGE,
        ),
      ),
    ).toMatchObject({ color: 'red', effect: 'reload' });
    expect(
      assetAdminFailure(
        'updateKeys',
        new AssetKeysChangedError({} as AssetKeySet),
      ),
    ).toMatchObject({ color: 'yellow', effect: 'reload' });
    expect(
      assetAdminFailure(
        'unfreeze',
        new AssetAdminOutcomeUnknownError('unknown text', refusal),
      ),
    ).toEqual({
      title: 'Outcome unknown',
      message: 'unknown text',
      color: 'yellow',
      effect: 'reload',
    });
    expect(
      assetAdminFailure('freeze', new SignerChangedError('a', 'b')),
    ).toMatchObject({ title: 'Nothing sent', color: 'yellow' });
    expect(assetAdminFailure('freeze', new Error('boom'))).toEqual({
      title: 'Freeze change failed',
      message: 'boom',
      color: 'red',
      effect: 'none',
    });
  });
});
