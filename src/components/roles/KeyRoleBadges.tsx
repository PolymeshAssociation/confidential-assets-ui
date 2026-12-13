import type {
  IdentityRoleClaims,
  RoleRequirements,
} from '@/services/confidential/roleClaims';
import type { RoleLookup } from '@/types/lookup';
import { RoleClaimBadge } from './RoleClaimBadge';
import { lookupBadge, roleGates, statusBadge } from './roleClaimView';

const KEY_ROLES = ['Auditor', 'Mediator'] as const;

interface KeyRoleBadgesProps {
  /** null: the requirements are not read; nothing is shown. */
  requirements: RoleRequirements | null;
  /** The role claims of the identity the key is registered to. */
  lookup: RoleLookup<IdentityRoleClaims> | undefined;
}

/**
 * "Auditor" and "Mediator" badges for a registered key, each only when the network gates that
 * role, coloured by whether the key's identity holds the role's claim.
 */
export function KeyRoleBadges({ requirements, lookup }: KeyRoleBadgesProps) {
  if (!requirements) return null;
  return (
    <>
      {KEY_ROLES.map((role) => {
        const requirement = requirements[role];
        if (!requirement) return null;
        const badge =
          lookup?.state === 'ready'
            ? statusBadge(lookup.value.roles[role], lookup.value.chainNowMs)
            : lookupBadge(lookup?.state ?? 'loading');
        return (
          <RoleClaimBadge
            key={role}
            badge={badge}
            prefix={role}
            explanation={roleGates(role, requirement.specRole)}
          />
        );
      })}
    </>
  );
}
