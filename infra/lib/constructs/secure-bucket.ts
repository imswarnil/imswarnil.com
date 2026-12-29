/**
 * The only way a bucket is made in this project (docs/brief.md section 7).
 *
 * Always: Block Public Access, no ACLs, encryption at rest, TLS only, unfinished uploads removed
 * after 7 days, kept when its stack is deleted. Optional: versioning (old versions go after
 * 30 days) and an expiry for everything in it.
 */
import { Duration, RemovalPolicy } from 'aws-cdk-lib';
import * as s3 from 'aws-cdk-lib/aws-s3';
import { Construct } from 'constructs';
import type { DataClass } from '../config';
import { setDataClass } from '../tagging';

/** A whole bucket name: 3 to 63 lower-case letters, digits and hyphens. No dots (they break TLS). */
const EXACT_NAME = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

export interface SecureBucketProps {
  /**
   * Short name such as `imswarnil-logs`. S3 appends `-{account}-{region}-an` and reserves the result
   * for this account. The rule for every bucket: give this, or `exactName`, never both.
   */
  readonly namePrefix?: string;
  /**
   * The whole name, in S3's shared namespace, with nothing added. The exception, for a name the
   * owner chose: nobody else can take it while the bucket exists, but nothing reserves it before
   * the bucket is made or after it is deleted.
   */
  readonly exactName?: string;
  readonly dataClass: DataClass;
  /** Keep old versions of changed files, for 30 days. Default: no versioning. */
  readonly versioned?: boolean;
  /** Delete every object this many days after it was written. Default: never. */
  readonly expireAfterDays?: number;
}

export class SecureBucket extends Construct {
  public readonly bucket: s3.Bucket;

  constructor(scope: Construct, id: string, props: SecureBucketProps) {
    super(scope, id);

    const lifecycleRules: s3.LifecycleRule[] = [
      { id: 'abort-unfinished-uploads', abortIncompleteMultipartUploadAfter: Duration.days(7) },
    ];
    if (props.expireAfterDays !== undefined) {
      lifecycleRules.push({
        id: `expire-after-${props.expireAfterDays}-days`,
        expiration: Duration.days(props.expireAfterDays),
      });
    }
    if (props.versioned) {
      lifecycleRules.push({
        id: 'remove-old-versions-after-30-days',
        noncurrentVersionExpiration: Duration.days(30),
      });
    }

    if ((props.namePrefix === undefined) === (props.exactName === undefined)) {
      throw new Error('SecureBucket: give namePrefix or exactName, one of the two.');
    }
    if (props.exactName !== undefined && !EXACT_NAME.test(props.exactName)) {
      throw new Error(
        `SecureBucket: '${props.exactName}' is not a bucket name (lower-case letters, digits, hyphens).`,
      );
    }
    const name: Pick<s3.BucketProps, 'bucketName' | 'bucketNamePrefix' | 'bucketNamespace'> =
      props.exactName !== undefined
        ? { bucketName: props.exactName }
        : {
            bucketNamePrefix: props.namePrefix,
            bucketNamespace: s3.BucketNamespace.ACCOUNT_REGIONAL,
          };

    this.bucket = new s3.Bucket(this, 'Bucket', {
      ...name,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      // S3-managed keys: free. A customer-managed KMS key costs $1 a month (brief section 15).
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      minimumTLSVersion: 1.2,
      versioned: props.versioned ?? false,
      lifecycleRules,
      // Deleting the stack never deletes the data. Removing a bucket is its own, approved step.
      removalPolicy: RemovalPolicy.RETAIN,
    });

    setDataClass(this, props.dataClass);
  }
}
