/**
 * The dev-only entry point: the guided demo and its signer. Loaded only through `loadDemo`
 * (src/components/demo/loadDemo.ts); a production build has no chunk for this folder.
 */

export {
  DEMO_ROLES,
  DEV_SIGNER_MARKER,
  DevSignerRefused,
  createDevSigner,
} from './devSigner';
export type { DemoRole, DemoSubmitter, DevSigner } from './devSigner';

export { DemoRoot } from './demo/DemoRoot';
export { DemoWalkthrough } from './demo/DemoWalkthrough';
