/**
 * Project settings that are not about identity. Edit here, nowhere else.
 * Identity (account, Region, profiles) lives in aws-identity.json: see identity.ts.
 */

export type Stage = 'staging' | 'prod';
/** Shared things belong to no stage; they are tagged Stage=shared. */
export type StageTag = Stage | 'shared';
export type DataClass = 'public' | 'internal' | 'personal' | 'sensitive';

export interface GithubRepo {
  /** GitHub login that owns the repo. */
  readonly owner: string;
  /** Repo name, without the owner. */
  readonly repo: string;
}

export interface ProjectConfig {
  /** Value of the Project tag. */
  readonly name: string;
  /** Short prefix for every resource name. */
  readonly prefix: string;
  readonly domain: string;
  /**
   * The blog, a Ghost site of its own. There is one, so both stages know it by this address. Only
   * read, and only once a stage has the secret its webhook signs with (functions/messages/ghost.mjs).
   */
  readonly blogAddress: string;
  readonly budget: {
    readonly monthlyUsd: number;
    /** Alerts when actual cost passes these percentages of the budget. */
    readonly alertAtPercent: readonly number[];
  };
  /**
   * Where budget alerts go. Always null in this file, which is public: bin/imswarnil.ts takes the address
   * from "alert_email" in aws-identity.json, which is not in the repo.
   * While this is null the budget is created without alerts and synth prints a warning.
   */
  readonly alertEmail: string | null;
  readonly trail: {
    /**
     * true: one trail, home in the selected Region, applied to every enabled Region, so that
     * IAM, STS and CloudFront events (which AWS records in us-east-1) are kept too.
     * false: the fallback if AWS refuses a multi-Region trail in this project type.
     * See docs/adr/0007-cloudtrail-multi-region.md.
     */
    readonly multiRegion: boolean;
    readonly logRetentionDays: number;
  };
  /**
   * The role AWS gives the owner's sign-in (path included). It is the only principal allowed
   * to step into the read-only agent role. Read from the live project on 2026-12-29.
   */
  readonly ownerRolePath: string;
  /** null until a GitHub repo exists. While null, the GitHub OIDC stack is not created. */
  readonly github: GithubRepo | null;
  readonly site: {
    /**
     * The site bucket's whole name. The owner chose it on 2026-12-29: the domain with a hyphen,
     * no `imswarnil-` in front and no ending added by AWS. It is the one bucket in S3's shared
     * namespace, where a name belongs to whoever holds it: see docs/adr/0009-site-hosting.md.
     */
    readonly bucketName: string;
    /**
     * For CloudFront only. false while it answers on its own address: every response then says
     * noindex, whatever the pages say. The site at Cloudflare has its own (edge/headers.js).
     */
    readonly indexable: boolean;
    /** The site's own name and its certificate (us-east-1), once both exist. */
    readonly domain: { readonly name: string; readonly certificateArn: string } | null;
  };
  /** What staging does not share with the real site. It is never indexed. null: no staging. */
  readonly staging: {
    readonly bucketName: string;
    readonly domain: { readonly name: string; readonly certificateArn: string } | null;
    readonly siteAddress: string | null;
    readonly tableName: string;
  } | null;
  /** The newsletter: docs/adr/0010-app.md. The addresses are the owner's (2026-12-29). */
  readonly newsletter: {
    /**
     * Where the site answers, like https://example.com. While it is null there is no app stack and
     * no /api/ path on the site.
     */
    readonly siteAddress: string | null;
    /** The owner's name for the table. It stays for good, so it is never renamed. */
    readonly tableName: string;
    readonly authorName: string;
    readonly from: string;
    /** Where replies and questions go. */
    readonly contactAddress: string;
    /** Bounces come back here. A name with no other mail on it: the owner has not confirmed it. */
    readonly mailFromDomain: string;
    /** While SES keeps the project in its sandbox, it sends at most 200 emails a day. */
    readonly welcomeCapPerDay: number;
    readonly pushCapPerDay: number;
    /** The public half of the notification key pair. null: notifications are off. */
    readonly pushPublicKey: string | null;
  };
}

export const config: ProjectConfig = {
  name: 'imswarnil',
  prefix: 'imswarnil',
  domain: 'imswarnil.com',
  blogAddress: 'https://blog.imswarnil.com',
  budget: { monthlyUsd: 10, alertAtPercent: [50, 80, 100] },
  alertEmail: null,
  trail: { multiRegion: true, logRetentionDays: 90 },
  ownerRolePath: 'managed/AccountFullAccessRole',
  github: { owner: 'imswarnil', repo: 'imswarnil.com' },
  site: { bucketName: 'imswarnil-com', indexable: false, domain: null },
  staging: {
    bucketName: 'imswarnil-staging',
    domain: null,
    siteAddress: null,
    tableName: 'newsletter-staging',
  },
  newsletter: {
    siteAddress: 'https://imswarnil.com',
    tableName: 'newsletter',
    authorName: 'Swarnil Singhai',
    from: 'no-reply@imswarnil.com',
    contactAddress: 'contact@imswarnil.com',
    mailFromDomain: 'bounce.imswarnil.com',
    welcomeCapPerDay: 100,
    pushCapPerDay: 500,
    pushPublicKey: null,
  },
};
