import type {
  AssetRoleClaims,
  RoleRequirements,
} from '@/services/confidential/roleClaims';
import type {
  AssetMetadataKnownFields,
  AssetTemplateType,
} from '@/types/asset';
import type { RoleLookup } from '@/types/lookup';

export interface CustomField {
  key: string;
  value: string;
}

/** The auditor and mediator fields of a key form (Create Asset, and changing an asset's keys). */
export interface AccessControlValues {
  // Mediators and auditors (from account selection)
  selectedMediatorKeys: string[];
  selectedAuditorKeys: string[];
  // Manual inputs
  mediators: string[];
  auditors: string[];
}

export interface FormValues
  extends AssetMetadataKnownFields,
    AccessControlValues {
  // Template selection
  template: AssetTemplateType;

  // Asset name
  name: string;
  // Asset symbol
  symbol: string;
  // Number of decimal places for divisibility - 0 to 8 (max)
  decimals: number;

  // Custom fields
  customFields: CustomField[];
}

/** The role checks of the asset being created, shared by the modal's steps. */
export interface CreateAssetRoles {
  /** null: not read (yet). */
  requirements: RoleRequirements | null;
  /** The requirements could not be read. */
  requirementsFailed: boolean;
  retryRequirements: () => void;
  /** The checks for the creator and the picked keys. */
  lookup: RoleLookup<AssetRoleClaims>;
  retry: () => void;
  /** A key's name, or its short form. */
  keyName: (encryptionKey: string) => string;
}
