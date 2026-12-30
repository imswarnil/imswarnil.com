/**
 * Builds the whole CDK app. bin/imswarnil.ts calls it for real; the tests call it with their own
 * settings. Nothing here reads the environment.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { App, Validations } from 'aws-cdk-lib';
import { AwsSolutionsChecks } from 'cdk-nag';
import type { ProjectConfig, Stage } from './config';
import type { AwsIdentity } from './identity';
import { names } from './naming';
import { BaselineStack } from './stacks/baseline-stack';
import { GithubOidcStack } from './stacks/github-stack';
import { AppStack } from './stacks/app-stack';
import { HostingStack } from './stacks/hosting-stack';
import { MailStack } from './stacks/mail-stack';
import { SiteStack } from './stacks/site-stack';

export interface BuiltApp {
  readonly app: App;
  readonly baseline: BaselineStack;
  readonly site: SiteStack;
  readonly github?: GithubOidcStack;
  /** What is behind the real site's /api/ path. */
  readonly backend?: AppStack;
  readonly mail: MailStack;
  readonly hosting: HostingStack;
  readonly staging?: {
    readonly site: SiteStack;
    readonly hosting: HostingStack;
    readonly backend?: AppStack;
  };
}

/**
 * The feature flags in cdk.json. The CDK CLI hands them to the app itself; reading them here as
 * well means the tests and synth:offline produce exactly the templates the CLI would.
 */
function cdkJsonContext(): Record<string, unknown> {
  const file = path.join(__dirname, '..', 'cdk.json');
  return (
    (JSON.parse(fs.readFileSync(file, 'utf8')) as { context?: Record<string, unknown> }).context ??
    {}
  );
}

export function buildApp(identity: AwsIdentity, config: ProjectConfig, outdir?: string): BuiltApp {
  const app = new App({ outdir, context: cdkJsonContext() });

  // The construct ID is the stack name, so `cdk diff imswarnil-base` means what it says.
  const baseline = new BaselineStack(app, names.shared('base'), { identity, config });

  const github = config.github
    ? new GithubOidcStack(app, names.shared('github'), { identity, github: config.github })
    : undefined;
  // Its role carries the permissions boundary, which the baseline creates.
  github?.addStackDependency(baseline);

  const { staging } = config;
  // Made before anything sends, so that the domain is known to SES in good time.
  const mail = new MailStack(app, names.shared('mail'), { identity, config });

  /** One stage: what is behind /api/, once the site has an address, and the site itself. */
  const addStage = (stage: Stage, settings: ProjectConfig) => {
    const { siteAddress } = settings.newsletter;
    const backend = siteAddress
      ? new AppStack(app, names.staged(stage, 'app'), {
          identity,
          config: settings,
          stage,
          siteAddress,
        })
      : undefined;
    // Its roles carry the permissions boundary, and it sends through the shared domain.
    backend?.addStackDependency(baseline);
    backend?.addStackDependency(mail);

    const site = new SiteStack(app, names.staged(stage, 'site'), {
      identity,
      config: settings,
      stage,
      apiHost: backend?.apiHost,
    });
    if (github) {
      // The site's deploy role needs the boundary and GitHub's OIDC provider to exist first.
      site.addStackDependency(baseline);
      site.addStackDependency(github);
    }
    // The same site on Amplify, for as long as AWS keeps CloudFront from this account.
    const hosting = new HostingStack(app, names.staged(stage, 'hosting'), {
      identity,
      config: settings,
      stage,
      apiHost: backend?.apiHost,
    });
    if (github) {
      hosting.addStackDependency(baseline);
      hosting.addStackDependency(github);
    }
    return { site, hosting, backend };
  };

  const real = addStage('prod', config);
  // Staging is the same code with its own bucket, its own people and "noindex" for good.
  const second = staging
    ? addStage('staging', {
        ...config,
        site: { bucketName: staging.bucketName, indexable: false, domain: staging.domain },
        newsletter: {
          ...config.newsletter,
          siteAddress: staging.siteAddress,
          tableName: staging.tableName,
        },
      })
    : undefined;

  // Security checks on every synth (cdk-nag, AWS Solutions pack). A finding fails the synth
  // unless it is acknowledged, with its reason, next to the construct it concerns.
  Validations.of(app).addPlugins(new AwsSolutionsChecks(app, { verbose: true }));

  return { app, baseline, github, mail, ...real, staging: second };
}
