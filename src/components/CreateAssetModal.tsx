/**
 * Create Asset Modal
 *
 * Multi-step form for creating a confidential asset
 */

import { WizardStepper } from '@/components/common/WizardStepper';
import { RoleRequirementNote } from '@/components/roles';
import {
  WHO_GRANTS_TEXT,
  createAssetBlockReason,
  creatorBanner,
} from '@/components/roles/roleClaimView';
import { TEMPLATE_SPECIFIC_FIELDS } from '@/constants/assetFields';
import { useAsset } from '@/hooks/useAsset';
import { useChainLimits } from '@/hooks/useChainLimits';
import { useCompactStepper } from '@/hooks/useCompactStepper';
import { useConfidentialKey } from '@/hooks/useConfidentialKey';
import { usePolymesh } from '@/hooks/usePolymesh';
import { useAssetRoleClaims, useRoleRequirements } from '@/hooks/useRoleClaims';
import type { AssetMetadata } from '@/types/asset';
import { validateCustomFields } from '@/utils/assetValidation';
import { normalizeHexKey } from '@/utils/hex';
import { METADATA_TEMPLATES } from '@/utils/metadata';
import { shortenHex } from '@/utils/shortenHex';
import {
  Alert,
  Anchor,
  Button,
  Group,
  Modal,
  Stack,
  Text,
  Tooltip,
} from '@mantine/core';
import type { UseFormReturnType } from '@mantine/form';
import { useForm } from '@mantine/form';
import { IconShieldLock } from '@tabler/icons-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  accessControlLimitErrors,
  validateManualKeys,
} from './CreateAssetModal/accessControlValidation';
import { AccessControlStep } from './CreateAssetModal/steps/AccessControlStep';
import { AssetDetailsStep } from './CreateAssetModal/steps/AssetDetailsStep';
import { ReviewStep } from './CreateAssetModal/steps/ReviewStep';
import type {
  AccessControlValues,
  CreateAssetRoles,
  FormValues,
} from './CreateAssetModal/types';

interface CreateAssetModalProps {
  opened: boolean;
  onClose: () => void;
}

export function CreateAssetModal({ opened, onClose }: CreateAssetModalProps) {
  const [active, setActive] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { createAsset } = useAsset();
  const { polkadotApi, accountIdentity } = usePolymesh();
  const { keys } = useConfidentialKey();
  const { maxAuditors, maxMediators, maxEncryptionKeys } = useChainLimits();
  const [isValidating, setIsValidating] = useState(false);

  // A new step starts at the top: the modal would otherwise keep the previous step's scroll
  // position and hide the stepper.
  const stepperRef = useRef<HTMLDivElement>(null);
  // On a phone the steps drop their descriptions and shorten their labels, so that the three
  // stay on one row.
  const { narrow } = useCompactStepper();
  useEffect(() => {
    stepperRef.current?.closest('.mantine-Modal-content')?.scrollTo({ top: 0 });
  }, [active]);

  const form = useForm<FormValues>({
    initialValues: {
      template: 'basic',
      name: '',
      symbol: '',
      assetType: METADATA_TEMPLATES['basic'].value,
      assetSubType: '',
      description: '',
      decimals: 0,
      customFields: [],
      selectedMediatorKeys: [],
      selectedAuditorKeys: [],
      mediators: [],
      auditors: [],
    },
    validate: (values) => {
      if (active === 0) {
        const errors: Record<string, string | null> = {
          name: !values.name ? 'Name is required' : null,
          symbol: !values.symbol ? 'Symbol is required' : null,
          assetType: !values.assetType ? 'Asset type is required' : null,
          decimals:
            values.decimals < 0
              ? 'Decimals must be non-negative'
              : values.decimals > 8
                ? 'Decimals cannot exceed 8'
                : !Number.isInteger(values.decimals)
                  ? 'Decimals must be a whole number'
                  : null,
        };

        // Validate custom fields for duplicates
        const customFieldErrors = validateCustomFields(
          values.customFields,
          values.template,
        );
        Object.assign(errors, customFieldErrors);

        return errors;
      }
      if (active === 1) {
        return accessControlLimitErrors(values, {
          maxAuditors,
          maxMediators,
          maxEncryptionKeys,
        });
      }
      return {};
    },
  });

  const { values, setFieldError, validate, reset } = form;

  // Role checks: the chain's requirements, and the creator's and picked keys' claims. Nothing
  // is read while the modal is closed.
  const requirementsRead = useRoleRequirements();
  const requirements =
    requirementsRead.lookup.state === 'ready'
      ? requirementsRead.lookup.value.requirements
      : null;
  const subjects = useMemo(
    () =>
      opened
        ? {
            ...(accountIdentity ? { creatorDid: accountIdentity } : {}),
            auditors: [...values.selectedAuditorKeys, ...values.auditors],
            mediators: [...values.selectedMediatorKeys, ...values.mediators],
          }
        : null,
    [
      opened,
      accountIdentity,
      values.selectedAuditorKeys,
      values.auditors,
      values.selectedMediatorKeys,
      values.mediators,
    ],
  );
  const assetRoles = useAssetRoleClaims(subjects);
  const keyName = useCallback(
    (encryptionKey: string) => {
      const target = normalizeHexKey(encryptionKey);
      const key = keys.find(
        (k) => normalizeHexKey(k.encryptionPublicKey) === target,
      );
      return key?.alias || shortenHex(encryptionKey);
    },
    [keys],
  );
  const roles: CreateAssetRoles = {
    requirements,
    requirementsFailed: requirementsRead.lookup.state === 'failed',
    retryRequirements: requirementsRead.retry,
    lookup: assetRoles.lookup,
    retry: assetRoles.retry,
    keyName,
  };
  const blockReason = createAssetBlockReason(assetRoles.lookup, (row) =>
    keyName(row.encryptionKey ?? ''),
  );
  const banner = creatorBanner(assetRoles.lookup, !!requirements?.AssetCreator);

  const checkManualKeys = async () => {
    setIsValidating(true);
    try {
      return await validateManualKeys(values, setFieldError, polkadotApi);
    } finally {
      setIsValidating(false);
    }
  };

  const nextStep = async () => {
    const validation = validate();
    if (!validation.hasErrors) {
      // Perform async validation for step 2 (Access Control)
      if (active === 1) {
        const isValid = await checkManualKeys();
        if (!isValid) return;
      }
      setActive((current) => (current < 2 ? current + 1 : current));
    }
  };

  const prevStep = () =>
    setActive((current) => (current > 0 ? current - 1 : current));

  const handleSubmit = async () => {
    const validation = validate();
    if (validation.hasErrors) return;

    setIsSubmitting(true);
    try {
      // A claim can lapse or be revoked while the form is open: check again at the best head.
      // A refusal stops here (the Review table now shows why); a failed check doesn't: the
      // chain decides.
      try {
        const fresh = await assetRoles.recheck();
        if (!fresh.ok) return;
      } catch (err) {
        console.warn('Role claims recheck failed, submitting anyway:', err);
      }

      // Build metadata object
      const metadata: AssetMetadata = {
        assetType: values.assetType,
        // Note: name, symbol, and decimals are NOT included in metadata
        // They are passed as separate parameters to createAsset
      };

      // Add optional fields
      if (values.assetSubType) metadata.assetSubType = values.assetSubType;
      if (values.description) metadata.description = values.description;

      // Universal fields
      if (values.website) metadata.website = values.website;
      if (values.whitepaper) metadata.whitepaper = values.whitepaper;
      if (values.metadataUri) metadata.metadataUri = values.metadataUri;
      if (values.jurisdiction) metadata.jurisdiction = values.jurisdiction;
      if (values.issuer) metadata.issuer = values.issuer;
      if (values.issuerIdentifier)
        metadata.issuerIdentifier = values.issuerIdentifier;

      // Financial Identifiers
      if (values.isin) metadata.isin = values.isin;
      if (values.cusip) metadata.cusip = values.cusip;
      if (values.cins) metadata.cins = values.cins;
      if (values.sedol) metadata.sedol = values.sedol;
      if (values.figi) metadata.figi = values.figi;
      if (values.lei) metadata.lei = values.lei;

      // Template specific fields
      // We iterate over all possible fields and add them if they exist in values
      // This is safe because fields not relevant to the current template won't be filled
      TEMPLATE_SPECIFIC_FIELDS.forEach((field) => {
        if (values[field] !== undefined && values[field] !== '') {
          // @ts-expect-error - Dynamic assignment to metadata object. TypeScript can't verify that all
          // template fields exist in AssetMetadata, but we know they do since they're optional fields.
          metadata[field] = values[field];
        }
      });

      // Add custom fields
      values.customFields.forEach((field) => {
        if (field.key && field.value) {
          metadata[field.key] = field.value;
        }
      });

      // Build mediators list (combine selected + manual, filter out empty strings)
      const mediators = [
        ...values.selectedMediatorKeys,
        ...values.mediators.filter((m) => m.trim() !== ''),
      ];

      // Build auditors list (combine selected + manual, filter out empty strings)
      const auditors = [
        ...values.selectedAuditorKeys,
        ...values.auditors.filter((a) => a.trim() !== ''),
      ];

      // Create asset
      await createAsset({
        name: values.name,
        symbol: values.symbol,
        decimals: values.decimals,
        metadata,
        mediators,
        auditors,
      });

      // Reset and close
      reset();
      setActive(0);
      onClose();
    } catch (error) {
      console.error('Failed to create asset:', error);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleClose = () => {
    if (!isSubmitting) {
      reset();
      setActive(0);
      onClose();
    }
  };

  return (
    <Modal
      opened={opened}
      onClose={handleClose}
      title="Create confidential asset"
      size="lg"
      closeOnClickOutside={!isSubmitting}
      closeOnEscape={!isSubmitting}
    >
      {banner && (
        <Alert
          data-testid="role-banner-creator"
          color={banner.color}
          icon={<IconShieldLock size={16} />}
          title={`Asset creator role: ${banner.title}`}
          mb="md"
        >
          <Stack gap={6}>
            {banner.detail && <Text size="sm">{banner.detail}</Text>}
            <RoleRequirementNote requirement={requirements?.AssetCreator} />
            <Text size="xs" c="dimmed">
              {WHO_GRANTS_TEXT}
            </Text>
            {(assetRoles.lookup.state === 'failed' ||
              assetRoles.lookup.state === 'ready') && (
              <Anchor
                component="button"
                size="xs"
                onClick={assetRoles.retry}
                style={{ alignSelf: 'flex-start' }}
              >
                {assetRoles.lookup.state === 'failed' ? 'Retry' : 'Check again'}
              </Anchor>
            )}
          </Stack>
        </Alert>
      )}

      <WizardStepper ref={stepperRef} active={active} onStepClick={setActive}>
        {/* Step 1: Asset Details */}
        <WizardStepper.Step
          label={narrow ? 'Details' : 'Asset details'}
          description={narrow ? undefined : 'Basic information'}
        >
          <AssetDetailsStep form={form} />
        </WizardStepper.Step>

        {/* Step 2: Mediators & Auditors */}
        <WizardStepper.Step
          label={narrow ? 'Access' : 'Access control'}
          description={narrow ? undefined : 'Mediators and auditors'}
        >
          <AccessControlStep
            form={form as unknown as UseFormReturnType<AccessControlValues>}
            roles={roles}
          />
        </WizardStepper.Step>

        {/* Step 3: Review */}
        <WizardStepper.Step
          label="Review"
          description={narrow ? undefined : 'Confirm details'}
        >
          <ReviewStep form={form} roles={roles} />
        </WizardStepper.Step>
      </WizardStepper>

      <Group justify="flex-end" mt="xl">
        {active !== 0 && (
          <Button variant="default" onClick={prevStep} disabled={isSubmitting}>
            Back
          </Button>
        )}
        {active !== 2 ? (
          <Button onClick={nextStep} loading={isValidating}>
            Next step
          </Button>
        ) : (
          <Tooltip
            label={blockReason}
            disabled={!blockReason}
            multiline
            w={320}
            withArrow
          >
            {/* data-disabled, not disabled: a disabled button gets no hover, so no tooltip. */}
            <Button
              onClick={blockReason ? undefined : handleSubmit}
              loading={isSubmitting}
              data-disabled={blockReason ? true : undefined}
              aria-disabled={!!blockReason}
            >
              Create asset
            </Button>
          </Tooltip>
        )}
      </Group>
      {active === 2 && blockReason && (
        <Text
          size="xs"
          c="red"
          ta="right"
          mt={4}
          data-testid="create-asset-block-reason"
        >
          {blockReason}{' '}
          <Anchor component="button" size="xs" onClick={assetRoles.retry}>
            Check again
          </Anchor>
        </Text>
      )}
    </Modal>
  );
}
