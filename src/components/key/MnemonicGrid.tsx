import { Paper, SimpleGrid, Text } from '@mantine/core';

/** The words of a recovery phrase, numbered, in reading order. */
export function MnemonicGrid({ words }: { words: string[] }) {
  return (
    <Paper withBorder p="md" radius="md">
      <SimpleGrid cols={{ base: 2, xs: 3, sm: 4 }} spacing="xs">
        {words.map((word, i) => (
          <Text
            key={i}
            size="sm"
            ff="monospace"
            data-testid="mnemonic-word"
            style={{ userSelect: 'text' }}
          >
            <Text span c="dimmed" size="xs" mr={4}>
              {i + 1}.
            </Text>
            {word}
          </Text>
        ))}
      </SimpleGrid>
    </Paper>
  );
}
