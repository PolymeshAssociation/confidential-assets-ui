/**
 * The toolbar pieces of the list pages (Held and Created assets, My transfers, Keys): the
 * list header with its count, the view switch, the filter menu and the sort controls.
 */

import type { SortDirection } from '@/utils/sort';
import type { MantineBreakpoint } from '@mantine/core';
import {
  ActionIcon,
  Badge,
  Button,
  Checkbox,
  Divider,
  Group,
  Menu,
  SegmentedControl,
  Select,
  Text,
} from '@mantine/core';
import {
  IconFilter,
  IconLayoutGrid,
  IconList,
  IconSortAscending,
  IconSortDescending,
  IconX,
} from '@tabler/icons-react';
import { Fragment, type ReactNode } from 'react';

/** A list card's header: its title and the number of rows shown, then `children` on the right. */
export function ListHeader({
  title,
  count,
  children,
}: {
  title: ReactNode;
  count: ReactNode;
  children?: ReactNode;
}) {
  return (
    <Group justify="space-between" wrap="wrap">
      <Group gap="xs">
        <Text fw={500}>{title}</Text>
        <Badge variant="filled" size="md">
          {count}
        </Badge>
      </Group>
      <Group gap="xs" wrap="wrap">
        {children}
      </Group>
    </Group>
  );
}

/**
 * The grid/list switch. `values` names the two views (`['grid', 'list']`, `['cards', 'table']`):
 * the first shows the grid icon, the second the list icon.
 */
export function ViewModeSwitch<V extends string>({
  values,
  value,
  onChange,
  visibleFrom,
}: {
  values: readonly [grid: V, list: V];
  value: V;
  onChange: (value: V) => void;
  visibleFrom?: MantineBreakpoint;
}) {
  const [grid, list] = values;
  return (
    <SegmentedControl
      value={value}
      onChange={(next) => onChange(next as V)}
      data={[
        {
          value: grid,
          label: <ViewIcon icon={<IconLayoutGrid size={20} />} />,
        },
        { value: list, label: <ViewIcon icon={<IconList size={20} />} /> },
      ]}
      visibleFrom={visibleFrom}
    />
  );
}

function ViewIcon({ icon }: { icon: ReactNode }) {
  return <Group gap={4}>{icon}</Group>;
}

export interface FilterOption {
  label: string;
  checked: boolean;
  onToggle: () => void;
}

export interface FilterSection {
  label: string;
  options: FilterOption[];
  /** Shown, disabled, when `options` is empty. */
  emptyLabel?: string;
}

/**
 * "Filters": a menu of check boxes in sections, with the number of active filters on the
 * button and "Clear all filters" while any is set.
 */
export interface FilterMenuProps {
  sections: FilterSection[];
  activeCount: number;
  onClearAll: () => void;
}

export function FilterMenu({
  sections,
  activeCount,
  onClearAll,
}: FilterMenuProps) {
  return (
    <Menu shadow="md" width={300} position="bottom-start">
      <Menu.Target>
        <Button
          variant="default"
          leftSection={<IconFilter size={16} />}
          rightSection={
            activeCount > 0 && (
              <Badge variant="filled" circle>
                {activeCount}
              </Badge>
            )
          }
        >
          Filters
        </Button>
      </Menu.Target>
      <Menu.Dropdown>
        {sections.map((section, i) => (
          <Fragment key={section.label}>
            {i > 0 && <Divider my="xs" />}
            <Menu.Label>{section.label}</Menu.Label>
            {section.options.map((option) => (
              <Menu.Item
                key={option.label}
                closeMenuOnClick={false}
                leftSection={
                  <Checkbox
                    radius="sm"
                    size="xs"
                    checked={option.checked}
                    onChange={option.onToggle}
                    tabIndex={-1}
                  />
                }
              >
                {option.label}
              </Menu.Item>
            ))}
            {section.options.length === 0 && section.emptyLabel && (
              <Menu.Item disabled>{section.emptyLabel}</Menu.Item>
            )}
          </Fragment>
        ))}
        {activeCount > 0 && (
          <>
            <Divider my="xs" />
            <Menu.Item
              color="red"
              leftSection={<IconX size={16} />}
              onClick={onClearAll}
            >
              Clear all filters
            </Menu.Item>
          </>
        )}
      </Menu.Dropdown>
    </Menu>
  );
}

/** "Sort by:" a field, and the direction toggle. */
export interface SortControlsProps<F extends string> {
  options: { value: F; label: string }[];
  field: F;
  direction: SortDirection;
  onFieldChange: (field: F) => void;
  onToggleDirection: () => void;
}

export function SortControls<F extends string>({
  options,
  field,
  direction,
  onFieldChange,
  onToggleDirection,
}: SortControlsProps<F>) {
  return (
    <>
      <Text size="sm" c="dimmed">
        Sort by:
      </Text>
      <Select
        data={options}
        value={field}
        onChange={(value) => onFieldChange(value as F)}
        size="sm"
        w={150}
      />
      <ActionIcon variant="light" onClick={onToggleDirection} size="lg">
        {direction === 'asc' ? (
          <IconSortAscending size={18} />
        ) : (
          <IconSortDescending size={18} />
        )}
      </ActionIcon>
    </>
  );
}

/** The filter and sort row of a list: the filter menu, the sort controls, then `children`. */
export function ListToolbar<F extends string>({
  filter,
  sort,
  children,
}: {
  filter?: FilterMenuProps;
  /** Left out where the view sorts by its column headers (the list view). */
  sort?: SortControlsProps<F>;
  children?: ReactNode;
}) {
  return (
    <Group gap="sm" wrap="wrap">
      {filter && <FilterMenu {...filter} />}
      {sort && <SortControls {...sort} />}
      {children}
    </Group>
  );
}
