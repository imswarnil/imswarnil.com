/**
 * Entry point of the CDK app.
 *
 *   npm run synth            through the CDK CLI, with the project's profile
 *   npm run synth:offline    this file run directly: writes cdk.out, makes no AWS call at all
 */
import * as path from 'node:path';
import { buildApp } from '../lib/app';
import { config } from '../lib/config';
import { assertCredentialsMatch, loadIdentity } from '../lib/identity';

const identity = loadIdentity();
assertCredentialsMatch(identity);

// The CDK CLI says where to write (CDK_OUTDIR). Run directly, write next to the app.
const outdir = process.env.CDK_OUTDIR ? undefined : path.join(__dirname, '..', 'cdk.out');

const { app } = buildApp(
  identity,
  {
    ...config,
    alertEmail: identity.alertEmail ?? config.alertEmail,
    staging: config.staging && {
      ...config.staging,
      siteAddress: identity.stagingAddress ?? config.staging.siteAddress,
    },
  },
  outdir,
);
app.synth();
