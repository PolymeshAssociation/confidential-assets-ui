import { createContext } from 'react';
import type { ChainRecordStore } from './chainRecordStore';

/** The session's store of public transaction records (`ChainRecordProvider`). */
export const ChainRecordContext = createContext<ChainRecordStore | null>(null);
