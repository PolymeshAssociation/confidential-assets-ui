import { ErrorBoundary } from '@/components';
import { LibraryVersion } from '@/components/LibraryVersion';
import { SigningKeySelectionButton } from '@/components/SigningKeySelectionButton';
import { DemoMount } from '@/components/demo/DemoMount';
import { IndexerStatusBadge } from '@/components/indexer';
import { AssetProvider } from '@/context/asset';
import { ChainRecordProvider } from '@/context/chain-record';
import { ConfidentialKeyProvider } from '@/context/confidential-key';
import { IndexerProvider } from '@/context/indexer';
import { ModalProvider } from '@/context/modal';
import { NotificationProvider } from '@/context/notification';
import { PolymeshProvider } from '@/context/polymesh';
import { SettlementProvider } from '@/context/settlement';
import { ThemeProvider } from '@/context/theme';
import { TransactionProvider } from '@/context/transaction';
import { useConfidentialKey } from '@/hooks/useConfidentialKey';
import { useModal } from '@/hooks/useModal';
import { usePolymesh } from '@/hooks/usePolymesh';
import { useTheme } from '@/hooks/useTheme';
import { AssetManagementPage } from '@/pages/AssetManagementPage';
import { GuidesPage } from '@/pages/GuidesPage';
import { HomePage } from '@/pages/HomePage';
import { KeyManagementPage } from '@/pages/KeyManagementPage';
import { ObserverPage } from '@/pages/ObserverPage';
import { OversightPage } from '@/pages/OversightPage';
import { SettlementPage } from '@/pages/SettlementPage';
import {
  ActionIcon,
  Alert,
  AppShell,
  Box,
  Burger,
  Button,
  Container,
  Group,
  Image,
  Loader,
  NavLink,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import {
  IconAlertCircle,
  IconArrowsExchange,
  IconChartBar,
  IconEye,
  IconHelp,
  IconMoon,
  IconScale,
  IconShieldLock,
  IconSun,
  IconUserShield,
  IconWallet,
  type Icon,
} from '@tabler/icons-react';
import { useState } from 'react';
import {
  BrowserRouter,
  Link,
  Route,
  Routes,
  useLocation,
} from 'react-router-dom';

/** The pages in the navigation, in order. */
const NAV_ITEMS: { label: string; icon: Icon; to: string }[] = [
  { label: 'Dashboard', icon: IconChartBar, to: '/' },
  {
    label: 'Confidential accounts',
    icon: IconUserShield,
    to: '/confidential-accounts',
  },
  { label: 'Assets', icon: IconShieldLock, to: '/assets' },
  { label: 'Transfers', icon: IconArrowsExchange, to: '/settlements' },
  { label: 'Observer view', icon: IconEye, to: '/observer' },
  { label: 'Auditing and mediation', icon: IconScale, to: '/oversight' },
  { label: 'Guides', icon: IconHelp, to: '/guides' },
];

function AppLayout() {
  const { mode, toggleTheme } = useTheme();
  const {
    isConnecting,
    isWalletConnected,
    isWalletConnecting,
    error,
    disconnectWallet,
  } = usePolymesh();

  const { selectedKey } = useConfidentialKey();
  const { openWalletModal, openConfidentialAccountModal } = useModal();
  const location = useLocation();
  const [opened, setOpened] = useState(false);

  return (
    <AppShell
      header={{ height: 70 }}
      navbar={{
        width: 280,
        breakpoint: 'sm',
        collapsed: { mobile: !opened },
      }}
      padding="md"
    >
      <AppShell.Header>
        <Group h="100%" px="md" justify="space-between" wrap="nowrap">
          <Group gap="xs" wrap="nowrap" style={{ minWidth: 0, flex: 1 }}>
            <Burger
              opened={opened}
              onClick={() => setOpened(!opened)}
              hiddenFrom="sm"
              size="sm"
            />
            <Button
              component={Link}
              to="/"
              variant="subtle"
              color="dark"
              leftSection={
                <Image
                  src={`${import.meta.env.BASE_URL}polymesh-icon.svg`}
                  alt="Polymesh"
                  w={24}
                  h={24}
                  fit="contain"
                />
              }
              styles={{
                root: { padding: '0.5rem', height: 'auto', minWidth: 0 },
                section: { marginRight: 8 },
              }}
            >
              <Group gap="xs" wrap="nowrap">
                {/* On a phone the icon alone stands for the logo: the selected key's name
                    needs the room */}
                <Image
                  src={`${import.meta.env.BASE_URL}polymesh-logo.svg`}
                  alt="Polymesh"
                  h={18}
                  w="auto"
                  fit="contain"
                  visibleFrom="xs"
                />
                <Text
                  size="sm"
                  fw={600}
                  style={{
                    opacity: 0.9,
                    paddingLeft: 8,
                    borderLeft: '1px solid var(--mantine-color-dimmed)',
                  }}
                  visibleFrom="xs"
                >
                  Confidential
                </Text>
              </Group>
            </Button>
          </Group>

          <Group gap="xs" wrap="nowrap">
            {selectedKey ? (
              <Button
                variant="subtle"
                color="polyPink"
                rightSection={<IconUserShield size={20} />}
                maw={{ base: 150, md: 280 }}
                px={{ base: 'xs', md: 'md' }}
                title={selectedKey.alias}
                onClick={openConfidentialAccountModal}
              >
                <Text span inherit truncate="end">
                  {selectedKey.alias}
                </Text>
              </Button>
            ) : (
              <>
                <Button
                  variant="light"
                  color="polyPink"
                  leftSection={<IconUserShield size={18} />}
                  visibleFrom="md"
                  onClick={openConfidentialAccountModal}
                >
                  Confidential account
                </Button>
                <ActionIcon
                  variant="light"
                  color="polyPink"
                  size="lg"
                  hiddenFrom="md"
                  aria-label="Confidential account"
                  onClick={openConfidentialAccountModal}
                >
                  <IconUserShield size={18} />
                </ActionIcon>
              </>
            )}

            {isWalletConnected ? (
              <SigningKeySelectionButton />
            ) : (
              <Button
                variant="default"
                leftSection={<IconWallet size={18} />}
                onClick={openWalletModal}
                loading={isWalletConnecting}
                visibleFrom="sm"
              >
                Connect wallet
              </Button>
            )}

            <ActionIcon
              variant="subtle"
              color="dark"
              onClick={toggleTheme}
              size="lg"
              visibleFrom="sm"
            >
              {mode === 'dark' ? <IconSun size={20} /> : <IconMoon size={20} />}
            </ActionIcon>
          </Group>
        </Group>
      </AppShell.Header>

      <AppShell.Navbar p="md">
        <Stack gap="xs">
          {NAV_ITEMS.map(({ label, icon: NavIcon, to }) => (
            <NavLink
              key={to}
              label={label}
              leftSection={<NavIcon size={20} />}
              component={Link}
              to={to}
              active={location.pathname === to}
              onClick={() => setOpened(false)}
            />
          ))}

          {/* Selected Key Display (Mobile Only) */}
          {selectedKey && (
            <>
              <Text
                size="xs"
                c="dimmed"
                mt="md"
                mb="xs"
                px="xs"
                fw={500}
                hiddenFrom="sm"
              >
                SELECTED CONFIDENTIAL ACCOUNT
              </Text>
              <NavLink
                label={selectedKey.alias}
                description="Active confidential account"
                leftSection={<IconUserShield size={20} />}
                onClick={() => {
                  openConfidentialAccountModal();
                  setOpened(false);
                }}
                hiddenFrom="sm"
              />
            </>
          )}

          <Text size="xs" c="dimmed" mt="md" mb="xs" px="xs" fw={500}>
            OTHER
          </Text>
          <NavLink
            label="Theme"
            description={mode === 'dark' ? 'Dark mode' : 'Light mode'}
            leftSection={
              mode === 'dark' ? <IconMoon size={20} /> : <IconSun size={20} />
            }
            onClick={toggleTheme}
          />

          <Text
            size="xs"
            c="dimmed"
            mt="md"
            mb="xs"
            px="xs"
            fw={500}
            hiddenFrom="sm"
          >
            WALLET CONNECTION
          </Text>
          {isWalletConnected ? (
            <NavLink
              label="Disconnect wallet"
              leftSection={<IconWallet size={20} />}
              color="red"
              onClick={() => {
                disconnectWallet();
                setOpened(false);
              }}
              hiddenFrom="sm"
            />
          ) : (
            <NavLink
              label="Connect wallet"
              leftSection={<IconWallet size={20} />}
              onClick={() => {
                openWalletModal();
                setOpened(false);
              }}
              hiddenFrom="sm"
            />
          )}

          <Text size="xs" c="dimmed" mt="md" mb="xs" px="xs" fw={500}>
            INDEXER
          </Text>
          <Group px="xs">
            <IndexerStatusBadge />
          </Group>
        </Stack>
        <Box mt="auto" pt="md">
          <LibraryVersion />
        </Box>
      </AppShell.Navbar>

      <AppShell.Main>
        {isConnecting ? (
          <Stack align="center" justify="center" h="100%" gap="md">
            <Loader size="lg" />
            <Text size="lg" fw={500}>
              Connecting to Polymesh...
            </Text>
            <Text size="sm" c="dimmed">
              Establishing connection to chain
            </Text>
          </Stack>
        ) : error ? (
          <Container size="sm" py="xl">
            <Stack gap="lg">
              <Alert
                icon={<IconAlertCircle size={24} />}
                title="Connection error"
                color="red"
                variant="filled"
              >
                Unable to connect to the Polymesh network.
              </Alert>

              <div>
                <Title order={3} mb="sm">
                  Error details
                </Title>
                <Text size="sm" c="dimmed">
                  {error}
                </Text>
              </div>

              <div>
                <Title order={3} mb="sm">
                  What you can try
                </Title>
                <Stack gap="xs">
                  <Text size="sm">• Check your internet connection</Text>
                  <Text size="sm">• Reload the page to try again</Text>
                  <Text size="sm">
                    • The network may be temporarily unavailable
                  </Text>
                </Stack>
              </div>

              <div>
                <Title order={3} mb="sm">
                  Need help?
                </Title>
                <Text size="sm">
                  If this issue persists, please contact the Polymesh team for
                  support.
                </Text>
              </div>

              <Button onClick={() => window.location.reload()} size="md">
                Reload page
              </Button>
            </Stack>
          </Container>
        ) : (
          <ErrorBoundary>
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route
                path="/confidential-accounts"
                element={<KeyManagementPage />}
              />
              <Route path="/assets" element={<AssetManagementPage />} />
              <Route path="/settlements" element={<SettlementPage />} />
              <Route path="/observer" element={<ObserverPage />} />
              <Route path="/oversight" element={<OversightPage />} />
              <Route path="/guides" element={<GuidesPage />} />
            </Routes>
            <DemoMount />
          </ErrorBoundary>
        )}
      </AppShell.Main>
    </AppShell>
  );
}

export function App() {
  return (
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <ThemeProvider>
        <NotificationProvider>
          <PolymeshProvider>
            <IndexerProvider>
              <ConfidentialKeyProvider>
                <ModalProvider>
                  <TransactionProvider>
                    <ChainRecordProvider>
                      <AssetProvider>
                        <SettlementProvider>
                          <AppLayout />
                        </SettlementProvider>
                      </AssetProvider>
                    </ChainRecordProvider>
                  </TransactionProvider>
                </ModalProvider>
              </ConfidentialKeyProvider>
            </IndexerProvider>
          </PolymeshProvider>
        </NotificationProvider>
      </ThemeProvider>
    </BrowserRouter>
  );
}

export default App;
