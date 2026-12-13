/** The failure notice of a settlement operation (`failureNotice` plus the settlement refusals). */

import { failureNotice, type FailureNotice } from '@/context/failureNotice';
import {
  InstantAffirmationUnavailableError,
  InstantSettlementRefusedError,
  InstantSettlementUnavailableError,
  LegProofRefusedError,
  RevertUnavailableError,
} from '@/services/confidential/settlement';
import { getErrorMessage } from '@/utils/error';
import { instantSettlementRefusalNotice } from './instantSettlementRefusal';
import { legRefusalNotice } from './legRefusal';

/**
 * A refusal with no effect is a failure (`failureTitle`, red); one the app acted on (refresh,
 * resync, rebuild) is "Not completed" (yellow). A transfer or step the chain would refuse is
 * "Not available" (yellow).
 */
function settlementRefusal(
  err: unknown,
  failureTitle: string,
): FailureNotice | undefined {
  let notice: { message: string; effect: string } | undefined;
  if (err instanceof LegProofRefusedError) {
    notice = legRefusalNotice(
      err.kind,
      err.dispatchError,
      getErrorMessage(err),
    );
  } else if (err instanceof InstantSettlementRefusedError) {
    notice = instantSettlementRefusalNotice(
      err.dispatchError,
      getErrorMessage(err),
    );
  }
  if (notice) {
    return notice.effect === 'none'
      ? { title: failureTitle, message: notice.message, color: 'red' }
      : { title: 'Not completed', message: notice.message, color: 'yellow' };
  }
  if (
    err instanceof InstantAffirmationUnavailableError ||
    err instanceof InstantSettlementUnavailableError ||
    err instanceof RevertUnavailableError
  ) {
    return { title: 'Not available', message: err.message, color: 'yellow' };
  }
  return undefined;
}

/** The notice of a failed settlement operation whose failure title is `failureTitle`. */
export function settlementFailureNotice(
  err: unknown,
  failureTitle: string,
): FailureNotice {
  return failureNotice(err, {
    failureTitle,
    extra: (e) => settlementRefusal(e, failureTitle),
  });
}
