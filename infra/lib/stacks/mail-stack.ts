/**
 * imswarnil-mail: the domain as a verified sender in Amazon SES. Both stages send through it, so it
 * belongs to neither. The owner adds the DNS records it asks for (they are in its outputs).
 */
import { CfnOutput, Stack, type StackProps } from 'aws-cdk-lib';
import * as ses from 'aws-cdk-lib/aws-ses';
import type { Construct } from 'constructs';
import type { ProjectConfig } from '../config';
import type { AwsIdentity } from '../identity';
import { applyTags } from '../tagging';

export interface MailStackProps extends StackProps {
  readonly identity: AwsIdentity;
  readonly config: ProjectConfig;
}

export class MailStack extends Stack {
  constructor(scope: Construct, id: string, props: MailStackProps) {
    const { identity, config } = props;
    super(scope, id, {
      ...props,
      env: { account: identity.accountId, region: identity.region },
      description: 'imswarnil: the domain as a sender of email.',
      terminationProtection: true,
    });
    applyTags(this, { stage: 'shared', component: 'mail', dataClass: 'internal' });
    const { mailFromDomain } = config.newsletter;

    const domain = new ses.EmailIdentity(this, 'Sender', {
      identity: ses.Identity.domain(config.domain),
      mailFromDomain,
    });

    domain.dkimRecords.forEach(({ name, value }, index) => {
      new CfnOutput(this, `DnsDkim${index + 1}`, {
        value: `${name} CNAME ${value}`,
        description: 'DNS record for the sender (DKIM).',
      });
    });
    new CfnOutput(this, 'DnsMailFromMx', {
      value: `${mailFromDomain} MX 10 feedback-smtp.${identity.region}.amazonses.com`,
      description: 'DNS record for the sender (where bounces go).',
    });
    new CfnOutput(this, 'DnsMailFromTxt', {
      value: `${mailFromDomain} TXT "v=spf1 include:amazonses.com ~all"`,
      description: 'DNS record for the sender (SPF).',
    });
  }
}
